import { CostBearer } from '@prisma/client';

/**
 * AUT-4049: a workshop order is billed in rounds. A full credit note or a supplementary billing
 * reopens the order and starts the next round; lines on invoices that still count are not billed again.
 */
export type BillingInvoice = {
  id?: string;
  billing_round?: number | null;
  fully_credited_at?: Date | null;
  cost_bearer?: CostBearer | null;
  claim_group?: string | null;
  items?: Array<{ workshop_task_line_item_id: string | null }>;
};

export type BillingOrder = {
  billing_round?: number | null;
  invoices?: BillingInvoice[] | null;
};

const bearerOf = (invoice: BillingInvoice) =>
  invoice.cost_bearer ?? CostBearer.CUSTOMER;

const lineIdsOf = (invoice: BillingInvoice) =>
  (invoice.items ?? []).flatMap(
    (item) => item.workshop_task_line_item_id ?? [],
  );

/** Invoices of the current round that were not credited in full: they block another draft. */
export function invoicesOfCurrentRound<T extends BillingInvoice>(order: {
  billing_round?: number | null;
  invoices?: T[] | null;
}): T[] {
  return (order.invoices ?? []).filter(
    (invoice) =>
      !invoice.fully_credited_at &&
      (invoice.billing_round ?? 0) === (order.billing_round ?? 0),
  );
}

/**
 * Whether a line is already billed (for this cost bearer, when split invoicing names one).
 * `excludeInvoiceId` is the draft that is being checked or regenerated itself.
 * A line of an earlier round is billed for every bearer, except the one whose invoice was credited.
 */
export function billedLineFilter(
  order: BillingOrder,
  excludeInvoiceId?: string,
) {
  const others = (order.invoices ?? []).filter(
    (invoice) => !excludeInvoiceId || invoice.id !== excludeInvoiceId,
  );
  const live = others.filter((invoice) => !invoice.fully_credited_at);
  const earlier = live.filter(
    (invoice) => (invoice.billing_round ?? 0) < (order.billing_round ?? 0),
  );
  const keys = (invoices: BillingInvoice[]) =>
    new Set(
      invoices.flatMap((invoice) =>
        lineIdsOf(invoice).map((id) => `${bearerOf(invoice)}:${id}`),
      ),
    );
  const anyBearer = new Set(live.flatMap(lineIdsOf));
  const earlierBearer = new Set(earlier.flatMap(lineIdsOf));
  const liveKeys = keys(live);
  const creditedKeys = keys(others.filter((i) => i.fully_credited_at));
  return (lineId: string, bearer?: CostBearer): boolean => {
    if (!bearer) return anyBearer.has(lineId);
    const key = `${bearer}:${lineId}`;
    return (
      liveKeys.has(key) || (earlierBearer.has(lineId) && !creditedKeys.has(key))
    );
  };
}
