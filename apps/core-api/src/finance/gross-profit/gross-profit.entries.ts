import { Prisma, WorkshopLineItemType } from '@prisma/client';
import {
  creditedHours,
  type SplitHours,
} from '../../workshop/workshop-kpi-split-hours.js';
import type { RevenueReportDocument } from '../finance-revenue-report.types.js';
import type {
  GrossProfitDocumentKind,
  GrossProfitEntry,
  GrossProfitRowKey,
  ItemCost,
} from './gross-profit.types.js';

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);

export type ItemFacts = {
  quantity: Prisma.Decimal;
  catalogItemId: string | null;
  lineType: WorkshopLineItemType | null;
  /** Billed from a workshop order (not a counter or manual invoice). */
  workshop: boolean;
  /** AUT-4352: hours of one billed unit; unset = the quantity is the hours. */
  hoursPerUnit?: Prisma.Decimal;
};

export type CreditFacts = {
  /** Credited quantity per invoice item. */
  quantities: ReadonlyMap<string, Prisma.Decimal>;
};

export type EntryContext = {
  items: ReadonlyMap<string, ItemFacts>;
  credits: ReadonlyMap<string, CreditFacts>;
  costs: ReadonlyMap<string, ItemCost>;
  hours: SplitHours;
  /** Margin report cost per `kind:id`; null = the sale has no cost basis. */
  carCosts: ReadonlyMap<string, Prisma.Decimal | null>;
};

/** Which report row an invoice line belongs to. */
export function rowOfItem(item: ItemFacts | undefined): GrossProfitRowKey {
  if (!item) return 'other';
  if (item.lineType === WorkshopLineItemType.LABOR) return 'labour';
  if (item.lineType === WorkshopLineItemType.PART) return 'parts_workshop';
  if (item.lineType === WorkshopLineItemType.FEE || !item.catalogItemId) {
    return 'other';
  }
  return item.workshop ? 'parts_workshop' : 'parts_counter';
}

function carEntry(
  document: RevenueReportDocument,
  context: EntryContext,
): GrossProfitEntry {
  const cost = context.carCosts.get(`${document.kind}:${document.id}`);
  const known = cost !== undefined && cost !== null;
  return {
    row: 'cars',
    id: document.id,
    kind: document.kind,
    revenue: document.net,
    knownRevenue: known ? document.net : ZERO,
    cost: cost ?? ZERO,
    hours: ZERO,
  };
}

/** Share of the invoice line a document stands for: +1, or minus/plus the credited share. */
function lineFactor(
  kind: GrossProfitDocumentKind,
  item: ItemFacts,
  credited: Prisma.Decimal | undefined,
): Prisma.Decimal {
  if (kind === 'invoice') return ONE;
  const share =
    credited && !item.quantity.isZero()
      ? Prisma.Decimal.min(ONE, credited.div(item.quantity).abs())
      : ZERO;
  return kind === 'credit_note' ? share.neg() : share;
}

function labourHours(
  document: RevenueReportDocument,
  itemId: string,
  item: ItemFacts,
  context: EntryContext,
): Prisma.Decimal {
  const hoursOf = (billed: Prisma.Decimal) =>
    item.hoursPerUnit ? billed.mul(item.hoursPerUnit) : billed;
  if (document.kind === 'invoice') {
    return context.hours.sold.get(itemId) ?? hoursOf(item.quantity);
  }
  const quantity =
    context.credits.get(document.id)?.quantities.get(itemId) ?? ZERO;
  const hours = creditedHours(context.hours, document.id, itemId, {
    quantity: hoursOf(quantity),
  });
  return document.kind === 'credit_note' ? hours.neg() : hours;
}

function lineEntry(
  document: RevenueReportDocument,
  itemId: string | null,
  net: Prisma.Decimal,
  context: EntryContext,
): GrossProfitEntry {
  const item = itemId ? context.items.get(itemId) : undefined;
  const row = rowOfItem(item);
  const entry: GrossProfitEntry = {
    row,
    id: document.id,
    kind: document.kind,
    revenue: net,
    knownRevenue: ZERO,
    cost: ZERO,
    hours: ZERO,
  };
  if (!item || !itemId) return entry;
  if (row === 'labour') {
    return {
      ...entry,
      knownRevenue: net,
      hours: labourHours(document, itemId, item, context),
    };
  }
  const cost = context.costs.get(itemId);
  if (!cost) return entry;
  const factor = lineFactor(
    document.kind,
    item,
    context.credits.get(document.id)?.quantities.get(itemId),
  );
  return {
    ...entry,
    knownRevenue: net.mul(cost.coverage),
    cost: cost.cost.mul(factor),
  };
}

/** Splits the revenue report's documents (with lines) into report rows. */
export function buildEntries(
  documents: readonly RevenueReportDocument[],
  context: EntryContext,
): GrossProfitEntry[] {
  return documents.flatMap((document) =>
    document.source === 'vehicle_sales'
      ? [carEntry(document, context)]
      : (document.lines ?? []).map((line) =>
          lineEntry(document, line.invoice_item_id, line.net, context),
        ),
  );
}
