import { ConflictException } from '@nestjs/common';
import { AuditLogAction, Prisma } from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import { DOCUMENT_LINE_ORDER } from './document-line-order.js';

import Decimal = Prisma.Decimal;

export const SALES_ORDER_QUANTITY_UNBILLED_CODE =
  'SALES_ORDER_QUANTITY_UNBILLED';

type QuantityLine = {
  catalog_item_id: string | null;
  description: string;
  quantity: Decimal | number | string;
  unit_price: Decimal | number | string;
};

type OrderedLine = QuantityLine & { catalog_item?: { sku: string } | null };

export type UnbilledLine = {
  itemNo: string | null;
  description: string;
  ordered: string;
  billed: string;
  missing: string;
};

type Demand = { line: OrderedLine; ordered: Decimal; open: Decimal };

/** Takes billed quantity from every line of `supply` that matches, until the demand is covered. */
function consume(
  demand: Demand,
  supply: { line: QuantityLine; left: Decimal }[],
  matches: (billed: QuantityLine) => boolean,
): void {
  for (const billed of supply) {
    if (!matches(billed.line)) continue;
    const taken = Decimal.min(demand.open, billed.left);
    billed.left = billed.left.sub(taken);
    demand.open = demand.open.sub(taken);
  }
}

/** One demand per part (all its lines together); a line without a part stands for itself. */
function orderDemands(orderLines: OrderedLine[]): Demand[] {
  const parts = new Map<string, Demand>();
  const demands: Demand[] = [];
  for (const line of orderLines) {
    const quantity = new Decimal(line.quantity);
    const known = line.catalog_item_id
      ? parts.get(line.catalog_item_id)
      : undefined;
    if (known) {
      known.ordered = known.ordered.add(quantity);
      known.open = known.open.add(quantity);
      continue;
    }
    const demand = { line, ordered: quantity, open: quantity };
    demands.push(demand);
    if (line.catalog_item_id) parts.set(line.catalog_item_id, demand);
  }
  return demands;
}

/**
 * AUT-4437: what the order asks for and the invoice does not bill. Parts are compared per catalog item. Lines without
 * a part are paired by text and then by price, so a changed text alone is not a missing line. Lines the invoice adds
 * never count.
 */
export function findUnbilledLines(
  orderLines: OrderedLine[],
  invoiceLines: QuantityLine[],
): UnbilledLine[] {
  const supply = invoiceLines.map((line) => ({
    line,
    left: new Decimal(line.quantity),
  }));
  const demands = orderDemands(orderLines);
  const free = demands.filter((demand) => !demand.line.catalog_item_id);
  for (const demand of demands) {
    const part = demand.line.catalog_item_id;
    if (part)
      consume(demand, supply, (billed) => billed.catalog_item_id === part);
  }
  for (const demand of free) {
    consume(
      demand,
      supply,
      (billed) =>
        !billed.catalog_item_id &&
        billed.description === demand.line.description,
    );
  }
  for (const demand of free) {
    consume(
      demand,
      supply,
      (billed) =>
        !billed.catalog_item_id &&
        new Decimal(billed.unit_price).equals(demand.line.unit_price),
    );
  }
  return demands
    .filter((demand) => demand.open.gt(0))
    .map(({ line, ordered, open }) => ({
      itemNo: line.catalog_item?.sku ?? null,
      description: line.description,
      ordered: ordered.toString(),
      billed: ordered.sub(open).toString(),
      missing: open.toString(),
    }));
}

/**
 * Refuses to issue an invoice that bills less than its order unless the caller confirmed that the rest is dropped.
 * Returns what is dropped. Runs before the invoice number is allocated.
 */
export async function assertUnbilledQuantityConfirmed(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    salesOrderId: string;
    invoiceLines: QuantityLine[];
    confirmed: boolean;
  },
): Promise<UnbilledLine[]> {
  const orderLines = await tx.salesOrderItem.findMany({
    where: {
      tenant_id: params.tenantId,
      sales_order_id: params.salesOrderId,
    },
    orderBy: [...DOCUMENT_LINE_ORDER],
    select: {
      catalog_item_id: true,
      description: true,
      quantity: true,
      unit_price: true,
      catalog_item: { select: { sku: true } },
    },
  });
  const unbilledLines = findUnbilledLines(orderLines, params.invoiceLines);
  if (unbilledLines.length > 0 && !params.confirmed) {
    throw new ConflictException({
      code: SALES_ORDER_QUANTITY_UNBILLED_CODE,
      message: 'The invoice bills less than the sales order.',
      unbilledLines,
    });
  }
  return unbilledLines;
}

/** The audit record of the choice to drop the rest, on the sales order. */
export async function recordDroppedQuantity(
  auditService: AuditService,
  tx: Prisma.TransactionClient,
  params: {
    salesOrderId: string;
    invoiceId: string;
    invoiceNumber: string;
    unbilledLines: UnbilledLine[];
  },
): Promise<void> {
  if (params.unbilledLines.length === 0) return;
  await auditService.recordTenantMutation(
    {
      entityType: 'SalesOrder',
      entityId: params.salesOrderId,
      action: AuditLogAction.UPDATE,
      source: 'sales_order_unbilled_dropped',
      after: {
        invoice_id: params.invoiceId,
        invoice_number: params.invoiceNumber,
        dropped_quantities: params.unbilledLines,
      },
    },
    tx,
  );
}
