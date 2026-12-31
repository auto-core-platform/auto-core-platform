import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  quantityLeftForAllocation,
  type SalesPickPlan,
  type SaleStockLine,
} from './invoice-sales-picks.helpers.js';

/**
 * AUT-3359: coded answer when a part is short while issuing. Names the part number, the quantity needed by all lines
 * of that part together and the quantity available for them (open stock plus this order's picks).
 * Only runs on the failure path, so the part number lookup costs nothing when stock suffices.
 */
export async function salesStockInsufficientError(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  invoiceItems: SaleStockLine[];
  /** Index of the line whose allocation ran out of stock. */
  failedIndex: number;
  /** What that line still lacks. */
  missing: Prisma.Decimal;
  pickPlan: SalesPickPlan | null;
}): Promise<ConflictException> {
  const { tx, tenantId, invoiceItems, failedIndex, missing, pickPlan } = params;
  const failed = invoiceItems[failedIndex];
  const catalogItemId = failed.catalog_item_id as string;

  let required = new Prisma.Decimal(0);
  let shortfall = missing;
  invoiceItems.forEach((line, index) => {
    if (line.catalog_item_id !== catalogItemId) return;
    const quantity = new Prisma.Decimal(line.quantity);
    required = required.add(quantity);
    // Stock is used up at the failed line, so every later line of the part lacks all it still needs.
    if (index > failedIndex) {
      shortfall = shortfall.add(
        quantityLeftForAllocation(pickPlan, line.id, quantity),
      );
    }
  });

  const part = await tx.catalogItem.findFirst({
    where: { id: catalogItemId, tenant_id: tenantId },
    select: { sku: true },
  });
  const details = {
    itemNo: part?.sku ?? failed.description,
    requested: required.toString(),
    available: required.sub(shortfall).toString(),
  };
  return new ConflictException({
    code: 'SALES_STOCK_INSUFFICIENT',
    message: `Insufficient ATP for item ${details.itemNo} (Req: ${details.requested}, Available: ${details.available})`,
    ...details,
  });
}
