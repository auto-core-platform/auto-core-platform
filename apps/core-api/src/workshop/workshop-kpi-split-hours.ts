import { CostBearer, CreditNoteStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { effectiveLineCostBearer } from '../invoices/invoice-split.helpers.js';

/**
 * AUT-3940: a GOODWILL labor line is billed on two invoices (customer share and
 * goodwill share) that each carry the full quantity, or quantity 1 when the price
 * does not divide evenly. Its hours therefore come from the order line, count once
 * and are shared between the invoices by net amount.
 */
export type SplitHours = {
  /** Invoice item id -> share of the order line hours. */
  sold: Map<string, Prisma.Decimal>;
  /** `${creditNoteId}:${invoiceItemId}` -> hours the credit note takes back. */
  credited: Map<string, Prisma.Decimal>;
};

type SplitOrder = {
  tasks: Array<{
    cost_bearer?: CostBearer | null;
    line_items: Array<{
      id: string;
      type: string;
      quantity: Prisma.Decimal;
      cost_bearer?: CostBearer | null;
    }>;
  }>;
};

type NetLine = {
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  line_total: Prisma.Decimal | null;
};

type SplitItem = NetLine & {
  id: string;
  workshop_task_line_item_id: string | null;
  invoice: { total_net: Prisma.Decimal; items: NetLine[] };
  credit_note_items: Array<{
    quantity: Prisma.Decimal;
    snapshot: Prisma.JsonValue;
    credit_note: { id: string; date: Date };
  }>;
};

const ZERO = new Prisma.Decimal(0);

function lineNet(line: NetLine): Prisma.Decimal {
  return line.line_total ?? line.quantity.mul(line.unit_price);
}

/** Order hours of every labor line that a cost bearer split can spread over invoices. */
function splitLineHours(orders: SplitOrder[]): Map<string, Prisma.Decimal> {
  const hours = new Map<string, Prisma.Decimal>();
  for (const task of orders.flatMap((order) => order.tasks)) {
    for (const line of task.line_items) {
      if (
        line.type === 'LABOR' &&
        effectiveLineCostBearer(task, line) === CostBearer.GOODWILL
      ) {
        hours.set(line.id, line.quantity);
      }
    }
  }
  return hours;
}

/** The item's net after the document discount, to compare with credited amounts. */
function documentLineNet(item: SplitItem): Prisma.Decimal {
  const lines = item.invoice.items.reduce(
    (sum, line) => sum.plus(lineNet(line)),
    ZERO,
  );
  const net = lineNet(item);
  return lines.isZero()
    ? net
    : net.mul(item.invoice.total_net).dividedBy(lines).toDecimalPlaces(2);
}

/** Id of the credit note that completes the credit of this item, with its date. */
function fullyCreditedBy(item: SplitItem) {
  const net = documentLineNet(item);
  let quantity = ZERO;
  let amount = ZERO;
  const credits = [...item.credit_note_items].sort(
    (a, b) => a.credit_note.date.getTime() - b.credit_note.date.getTime(),
  );
  for (const credit of credits) {
    const snapshot = credit.snapshot as { net?: string | number } | null;
    quantity = quantity.plus(credit.quantity.abs());
    amount = amount.plus(new Prisma.Decimal(snapshot?.net ?? 0).abs());
    if (quantity.gte(item.quantity.abs()) || amount.gte(net.abs())) {
      return { itemId: item.id, ...credit.credit_note };
    }
  }
  return null;
}

/**
 * The work was done once: crediting one of the invoices keeps the hours. Only the
 * credit note that leaves no invoice of the line billed takes them all back.
 */
function addLineShares(
  result: SplitHours,
  items: SplitItem[],
  hours: Prisma.Decimal,
): void {
  const total = items.reduce((sum, item) => sum.plus(lineNet(item)), ZERO);
  let distributed = ZERO;
  for (const item of items) {
    const share = total.isZero()
      ? hours.dividedBy(items.length)
      : hours.mul(lineNet(item)).dividedBy(total);
    result.sold.set(item.id, share);
    distributed = distributed.plus(share);
  }
  const credits = items.map(fullyCreditedBy).filter((credit) => !!credit);
  if (credits.length < items.length) return;
  const last = credits.sort((a, b) => b.date.getTime() - a.date.getTime())[0];
  result.credited.set(`${last.id}:${last.itemId}`, distributed);
}

/** A split line takes hours back only with the credit that unbills it everywhere. */
export function creditedHours(
  split: SplitHours,
  creditNoteId: string,
  invoiceItemId: string,
  creditItem: { quantity: Prisma.Decimal },
): Prisma.Decimal {
  return split.sold.has(invoiceItemId)
    ? (split.credited.get(`${creditNoteId}:${invoiceItemId}`) ?? ZERO)
    : creditItem.quantity;
}

export async function loadSplitHours(
  prisma: PrismaService,
  tenantId: string,
  report: {
    invoices: Array<{ workshop_order: SplitOrder | null }>;
    creditNotes: Array<{
      original_invoice: { workshop_order: SplitOrder | null };
    }>;
  },
  finalStatuses: Prisma.EnumInvoiceStatusFilter['in'],
): Promise<SplitHours> {
  const result: SplitHours = { sold: new Map(), credited: new Map() };
  const hours = splitLineHours(
    [
      ...report.invoices.map((invoice) => invoice.workshop_order),
      ...report.creditNotes.map((c) => c.original_invoice.workshop_order),
    ].filter((order) => !!order),
  );
  if (hours.size === 0) return result;
  const netSelect = { quantity: true, unit_price: true, line_total: true };
  // All invoices of the line, also those outside the report range or month.
  const items: SplitItem[] = await prisma.invoiceItem.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: [...hours.keys()] },
      invoice: { is: { tenant_id: tenantId, status: { in: finalStatuses } } },
    },
    select: {
      id: true,
      workshop_task_line_item_id: true,
      ...netSelect,
      invoice: {
        select: {
          total_net: true,
          items: { where: { tenant_id: tenantId }, select: netSelect },
        },
      },
      credit_note_items: {
        where: {
          tenant_id: tenantId,
          credit_note: {
            is: { tenant_id: tenantId, status: CreditNoteStatus.FINALIZED },
          },
        },
        select: {
          quantity: true,
          snapshot: true,
          credit_note: { select: { id: true, date: true } },
        },
      },
    },
  });
  for (const [lineId, lineHours] of hours) {
    const siblings = items.filter(
      (item) => item.workshop_task_line_item_id === lineId,
    );
    if (siblings.length > 0) addLineShares(result, siblings, lineHours);
  }
  return result;
}
