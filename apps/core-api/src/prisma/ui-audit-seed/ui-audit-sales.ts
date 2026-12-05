import { InvoiceStatus, SalesOrderStatus } from '@prisma/client';
import { CreditNotesService } from '../../credit-notes/credit-notes.service.js';
import type { CreateSalesOrderItemDto } from '../../sales/sales-order/dto/create-sales-order.dto.js';
import { SalesOrderService } from '../../sales/sales-order/sales-order.service.js';
import { SalesService } from '../../sales/sales.service.js';
import {
  retryExpiredTransaction as retry,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { viennaDate, viennaDay } from './ui-audit-dates.js';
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
): Promise<void> {
  let created = 0;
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
    if (existing) continue;
    await createSalesOrder(ctx, master, spec);
    created += 1;
  }
  ctx.log(
    `sales: ${created} sales orders created, ${SALES_ORDERS.length - created} already present`,
  );
}

async function createSalesOrder(
  ctx: UiAuditSeedContext,
  master: UiAuditMasterData,
  spec: SalesOrderSpec,
) {
  const orders = service(ctx, SalesOrderService);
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
    orders.create({
      customer_id: master.customers[spec.customer],
      notes: `${spec.key} · UI-Audit-Demo`,
      items,
    }),
  );
  const path =
    STATUS_PATH[spec.outcome] ??
    (spec.outcome === 'DRAFT' ? [] : COMPLETED_PATH);
  for (const status of path) {
    await retry(() => orders.update(order.id, { status }));
  }
  if (!spec.outcome.startsWith('INVOICE') && spec.outcome !== 'CREDITED')
    return;

  const draft = await retry(() => orders.createInvoiceFromOrder(order.id));
  if (spec.outcome === 'INVOICE_DRAFT') return;
  await service(ctx, SalesService).finalize(draft.id);

  if (spec.outcome === 'INVOICE_OVERDUE') {
    // The service always issues with today's date. An overdue invoice needs a due date in the
    // past, so the seed moves only the due date back (the legal invoice date stays today).
    await ctx.prisma.invoice.updateMany({
      where: {
        id: draft.id,
        tenant_id: ctx.tenantId,
        status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.FINALIZED] },
      },
      data: { due_date: viennaDay(-14) },
    });
  }
  if (spec.outcome === 'CREDITED') {
    const credits = service(ctx, CreditNotesService);
    const note = await credits.createFromInvoice(draft.id, {
      date: viennaDate(0),
      reason: 'Ware vom Kunden unbenutzt zurückgegeben',
      mode: 'FULL',
    });
    await credits.finalize(note.id, {
      expectedVersion: note.version,
      idempotencyKey: `${spec.key}-credit-note`,
    });
  }
}
