import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { coverageOf, sumIssues, type StockIssue } from './gross-profit.cost.js';
import type { ItemCost } from './gross-profit.types.js';

const ID_CHUNK = 1000;

/**
 * Cost of the billed pieces out of what the handover booked. Pieces that came back before billing are not billed, so
 * their return bookings are not taken off a second time.
 */
export function deliveredCost(
  billed: Prisma.Decimal,
  delivered: Prisma.Decimal,
  handover: readonly StockIssue[],
): ItemCost {
  const { quantity, cost } = sumIssues(handover);
  return {
    cost: cost.mul(billed).div(delivered),
    coverage: coverageOf(quantity, delivered),
  };
}

/**
 * AUT-4537: cost per line of a collective invoice. The stock left at the handover under the number of the delivery
 * note, so the way goes over the delivery line and not over the invoice number. Released links count too: the issued
 * invoice keeps its cost.
 */
export async function loadDeliveryCosts(
  prisma: PrismaService,
  tenantId: string,
  invoiceItemIds: readonly string[],
): Promise<Map<string, ItemCost>> {
  const costs = new Map<string, ItemCost>();
  for (let start = 0; start < invoiceItemIds.length; start += ID_CHUNK) {
    const links = await prisma.invoiceDeliveryLine.findMany({
      where: {
        tenant_id: tenantId,
        invoice_item_id: { in: invoiceItemIds.slice(start, start + ID_CHUNK) },
      },
      select: {
        invoice_item_id: true,
        quantity: true,
        delivery_line: {
          select: {
            quantity: true,
            stock_bookings: {
              // Only what the handover booked out, not the returns.
              where: { return_id: null },
              orderBy: { inventory_transaction: { seq: 'asc' } },
              select: {
                inventory_transaction: {
                  select: { quantity: true, cost_basis: true },
                },
              },
            },
          },
        },
      },
    });
    for (const { invoice_item_id: itemId, quantity, delivery_line } of links) {
      costs.set(
        itemId,
        deliveredCost(
          quantity,
          delivery_line.quantity,
          delivery_line.stock_bookings.map((row) => row.inventory_transaction),
        ),
      );
    }
  }
  return costs;
}
