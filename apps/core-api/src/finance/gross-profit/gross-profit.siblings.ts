import { CostBearer, InvoiceStatus, Prisma } from '@prisma/client';
import { isSplitBetweenPayers } from '../../workshop/workshop-kpi-split-hours.js';
import type { LineSibling } from './gross-profit.cost.js';

export type BilledLineItem = {
  id: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  line_total: Prisma.Decimal | null;
  invoice: {
    status: InvoiceStatus;
    cost_bearer: CostBearer;
    billing_round: number;
    fully_credited_at: Date | null;
  };
  workshop_task_line_item: {
    cost_bearer: CostBearer | null;
    customer_share_pct: Prisma.Decimal | null;
    workshop_task: { cost_bearer: CostBearer };
  } | null;
};

/**
 * The invoice items of one order line as cost sharing sees them. A line counts as split when its
 * order line says so and the goodwill payer has an invoice (without split invoicing, one invoice
 * bills the whole line). Drafts only matter for a split line.
 */
export function toLineSiblings(
  items: readonly BilledLineItem[],
): LineSibling[] {
  const line = items[0]?.workshop_task_line_item;
  const split =
    !!line &&
    isSplitBetweenPayers(line.workshop_task, line) &&
    items.some((item) => item.invoice.cost_bearer === CostBearer.GOODWILL);
  return items
    .filter((item) => split || item.invoice.status !== InvoiceStatus.DRAFT)
    .map(({ id, quantity, unit_price, line_total, invoice }) => ({
      id,
      // A fully credited round was billed again later: each round carries the cost once.
      group: invoice.fully_credited_at
        ? `round-${invoice.billing_round}`
        : 'open',
      net: line_total ?? quantity.mul(unit_price),
      ...(invoice.fully_credited_at
        ? { credited: { at: invoice.fully_credited_at, quantity } }
        : {}),
      ...(split &&
      (invoice.cost_bearer === CostBearer.CUSTOMER ||
        invoice.cost_bearer === CostBearer.GOODWILL)
        ? {
            payer: {
              bearer: invoice.cost_bearer,
              round: invoice.billing_round,
            },
          }
        : {}),
    }));
}
