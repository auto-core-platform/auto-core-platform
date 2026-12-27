import {
  InvoiceStatus,
  NotificationOutboxStatus,
  Prisma,
  PurchaseOrderStatus,
  SalesOrderStatus,
} from '@prisma/client';
import { openPickQuantity } from '../sales-order/sales-pick.helpers.js';

import Decimal = Prisma.Decimal;

/**
 * A draft invoice leaves the order open: its parts are still ordered, set aside and handed over. Only an issued
 * invoice closes it.
 */
export const NOT_YET_ISSUED = {
  OR: [{ invoice: null }, { invoice: { is: { status: InvoiceStatus.DRAFT } } }],
} satisfies Prisma.SalesOrderWhereInput;

/** Confirmed orders that still wait for their invoice: only these need parts. */
export const COUNTER_ORDER_STATUSES = [
  SalesOrderStatus.CONFIRMED,
  SalesOrderStatus.IN_PROGRESS,
  SalesOrderStatus.COMPLETED,
] as const;

const DAY_IN_MS = 86_400_000;

export interface CounterSupplierLine {
  catalog_item_id: string;
  quantity: Decimal;
  quantity_received: Decimal;
  sales_cancel_decision: string | null;
  purchase_order: { status: PurchaseOrderStatus };
}

export interface CounterPick {
  quantity: Decimal;
  released_quantity: Decimal;
  consumed_quantity: Decimal;
  createdAt: Date;
  pick_location: { code: string; name: string };
}

export interface CounterLine {
  id: string;
  catalog_item_id: string | null;
  quantity: Decimal;
  picks: CounterPick[];
  /** AUT-3363: held on a bin for this line, not yet set aside. */
  reservations?: { quantity: Decimal }[];
  purchase_order_items: CounterSupplierLine[];
}

export type CounterLineState = 'ORDERED' | 'READY' | 'COLLECTED';

export interface CounterLineProgress {
  /** True when a supplier line was ordered for this sales line. */
  ordered: boolean;
  state: CounterLineState | null;
  /** Still expected from the supplier. */
  onOrder: Decimal;
  /** Set aside for the customer. */
  ready: Decimal;
  collected: Decimal;
  /** Ordered by the customer, neither set aside nor handed over. */
  missing: Decimal;
  storagePlace: string | null;
  readySince: Date | null;
}

/**
 * The sales line this part was bought for is gone: removed, its order cancelled, or given another article.
 * Then the clerk has to say what happens to the supplier line.
 */
export function isAbandonedSupplierLine(line: {
  catalog_item_id: string;
  sales_order_item: { catalog_item_id: string | null } | null;
  sales_order: { status: SalesOrderStatus } | null;
}): boolean {
  return (
    line.sales_order?.status === SalesOrderStatus.CANCELLED ||
    line.sales_order_item?.catalog_item_id !== line.catalog_item_id
  );
}

function sum(values: Decimal[]): Decimal {
  return values.reduce((total, value) => total.add(value), new Decimal(0));
}

/** A supplier line still counts while the clerk has not dropped it and its order was not cancelled. */
export function activeSupplierLines<T extends CounterSupplierLine>(
  lines: readonly T[],
): T[] {
  return lines.filter(
    (line) =>
      line.sales_cancel_decision === null &&
      line.purchase_order.status !== PurchaseOrderStatus.CANCELLED,
  );
}

function outstandingOnOrder(lines: readonly CounterSupplierLine[]): Decimal {
  return sum(
    lines
      .filter(
        (line) => line.purchase_order.status !== PurchaseOrderStatus.COMPLETED,
      )
      .map((line) => Decimal.max(line.quantity.sub(line.quantity_received), 0)),
  );
}

function stateOf(
  line: CounterLine,
  amounts: { ready: Decimal; collected: Decimal; onOrder: Decimal },
): CounterLineState | null {
  if (amounts.collected.gte(line.quantity)) return 'COLLECTED';
  if (amounts.ready.add(amounts.collected).gte(line.quantity)) return 'READY';
  return amounts.onOrder.gt(0) ? 'ORDERED' : null;
}

export function lineProgress(line: CounterLine): CounterLineProgress {
  const supplier = activeSupplierLines(line.purchase_order_items).filter(
    (entry) => entry.catalog_item_id === line.catalog_item_id,
  );
  const openPicks = line.picks.filter((pick) => openPickQuantity(pick).gt(0));
  const ready = sum(openPicks.map((pick) => openPickQuantity(pick)));
  const collected = sum(line.picks.map((pick) => pick.consumed_quantity));
  const onOrder = outstandingOnOrder(supplier);
  const ordered = supplier.length > 0;
  const newest = openPicks.reduce<CounterPick | null>(
    (latest, pick) =>
      !latest || pick.createdAt > latest.createdAt ? pick : latest,
    null,
  );
  return {
    ordered,
    state: ordered ? stateOf(line, { ready, collected, onOrder }) : null,
    onOrder,
    ready,
    collected,
    missing: Decimal.max(line.quantity.sub(ready).sub(collected), 0),
    storagePlace: newest
      ? `${newest.pick_location.code} · ${newest.pick_location.name}`
      : null,
    readySince: newest?.createdAt ?? null,
  };
}

/**
 * Hands the free stock of each article to the lines in the given order and returns what stays short per line:
 * that is what has to be bought. Quantities already set aside or on order are not bought again.
 */
export function planShortages(
  lines: readonly CounterLine[],
  freeByItem: ReadonlyMap<string, Decimal>,
): Map<string, Decimal> {
  const free = new Map(freeByItem);
  const shortages = new Map<string, Decimal>();
  for (const line of lines) {
    if (!line.catalog_item_id) continue;
    const progress = lineProgress(line);
    const held = sum((line.reservations ?? []).map((row) => row.quantity));
    const open = Decimal.max(
      progress.missing.sub(progress.onOrder).sub(held),
      0,
    );
    const available = free.get(line.catalog_item_id) ?? new Decimal(0);
    const fromStock = Decimal.min(open, available);
    free.set(line.catalog_item_id, available.sub(fromStock));
    const short = open.sub(fromStock);
    if (short.gt(0)) shortages.set(line.id, short);
  }
  return shortages;
}

/**
 * Everything is there: something was ordered for the customer and every article line is set aside, handed over, or
 * (when nothing was ordered for it) covered by free stock.
 */
export function isEverythingThere(
  lines: readonly CounterLine[],
  freeByItem: ReadonlyMap<string, Decimal>,
): boolean {
  const articles = lines.filter((line) => line.catalog_item_id);
  const progress = articles.map((line) => ({
    line,
    ...lineProgress(line),
  }));
  if (!progress.some((entry) => entry.ordered && entry.ready.gt(0))) {
    return false;
  }
  const shortages = planShortages(
    progress.filter((entry) => !entry.ordered).map((entry) => entry.line),
    freeByItem,
  );
  return (
    shortages.size === 0 &&
    progress.every((entry) => !entry.ordered || entry.missing.eq(0))
  );
}

export function daysWaiting(readySince: Date, now: Date): number {
  return Math.max(
    Math.floor((now.getTime() - readySince.getTime()) / DAY_IN_MS),
    0,
  );
}

export function customerDisplayName(customer: {
  type: string;
  company_name: string | null;
  first_name: string;
  last_name: string;
}): string {
  if (customer.type === 'COMPANY' && customer.company_name) {
    return customer.company_name;
  }
  return `${customer.first_name} ${customer.last_name}`.trim();
}

export type EmailState = { emailSentAt: Date | null; emailFailed: boolean };

export const NO_EMAIL: EmailState = { emailSentAt: null, emailFailed: false };

/** An e-mail that will not go out must not read as sent: the clerk has to call. */
export function toEmailState(row: {
  status: NotificationOutboxStatus;
  createdAt: Date;
}): EmailState {
  const failed =
    row.status === NotificationOutboxStatus.FAILED ||
    row.status === NotificationOutboxStatus.SUPPRESSED;
  return failed
    ? { emailSentAt: null, emailFailed: true }
    : { emailSentAt: row.createdAt, emailFailed: false };
}
