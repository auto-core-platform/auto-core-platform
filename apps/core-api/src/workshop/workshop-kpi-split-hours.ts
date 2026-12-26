import {
  CostBearer,
  CreditNoteStatus,
  InvoiceStatus,
  Prisma,
} from '@prisma/client';
import { laborLineHours } from '../common/labor/labor-line-hours.js';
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
      // Required, so a caller cannot forget to select them (AUT-4352).
      is_fixed_price: boolean;
      standard_aw: Prisma.Decimal | null;
      cost_bearer?: CostBearer | null;
      customer_share_pct?: Prisma.Decimal | null;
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
  invoice: {
    status: InvoiceStatus;
    total_net: Prisma.Decimal;
    items: NetLine[];
  };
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

/** A share of 0 or 100 % (or none) leaves one payer and so one ordinary invoice. */
function hasTwoPayers(share: Prisma.Decimal | null | undefined): boolean {
  return !!share && share.gt(0) && share.lt(100);
}

/** True when a goodwill split bills the line to the customer and to the goodwill payer. */
export function isSplitBetweenPayers(
  task: { cost_bearer?: CostBearer | null },
  line: {
    cost_bearer?: CostBearer | null;
    customer_share_pct?: Prisma.Decimal | null;
  },
): boolean {
  return (
    effectiveLineCostBearer(task, line) === CostBearer.GOODWILL &&
    hasTwoPayers(line.customer_share_pct)
  );
}

/** Order hours of every labor line that a cost bearer split spreads over two invoices. */
function splitLineHours(orders: SplitOrder[]): Map<string, Prisma.Decimal> {
  const hours = new Map<string, Prisma.Decimal>();
  for (const task of orders.flatMap((order) => order.tasks)) {
    for (const line of task.line_items) {
      if (line.type === 'LABOR' && isSplitBetweenPayers(task, line)) {
        hours.set(line.id, laborLineHours(line));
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

/**
 * Id of the credit note that completes the credit of this item, with its date.
 * Amount-only credits (price reductions) count too: once the whole net is paid
 * back, the line is no longer billed, whatever the credited quantity.
 */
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
 * A draft sibling holds its share of the hours but books none, so issuing it later
 * does not change earlier periods. The work was done once: crediting one of the
 * invoices keeps the hours. Only the credit note that leaves no final invoice of
 * the line billed takes the booked hours back.
 */
function addLineShares(
  result: SplitHours,
  items: SplitItem[],
  hours: Prisma.Decimal,
): void {
  const total = items.reduce((sum, item) => sum.plus(lineNet(item)), ZERO);
  const booked = items.filter(
    (item) => item.invoice.status !== InvoiceStatus.DRAFT,
  );
  let distributed = ZERO;
  for (const item of booked) {
    const share = total.isZero()
      ? hours.dividedBy(items.length)
      : hours.mul(lineNet(item)).dividedBy(total);
    result.sold.set(item.id, share);
    distributed = distributed.plus(share);
  }
  const credits = booked.map(fullyCreditedBy).filter((credit) => !!credit);
  if (credits.length === 0 || credits.length < booked.length) return;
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
  finalStatuses: InvoiceStatus[],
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
  // All invoices of the line, also drafts and those outside the report range.
  const items: SplitItem[] = await prisma.invoiceItem.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: [...hours.keys()] },
      invoice: {
        is: {
          tenant_id: tenantId,
          status: { in: [InvoiceStatus.DRAFT, ...finalStatuses] },
        },
      },
    },
    select: {
      id: true,
      workshop_task_line_item_id: true,
      ...netSelect,
      invoice: {
        select: {
          status: true,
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
  const siblings = new Map<string, SplitItem[]>();
  for (const item of items) {
    const lineId = item.workshop_task_line_item_id ?? '';
    siblings.set(lineId, [...(siblings.get(lineId) ?? []), item]);
  }
  for (const [lineId, lineItems] of siblings) {
    const lineHours = hours.get(lineId);
    if (lineHours) addLineShares(result, lineItems, lineHours);
  }
  return result;
}
