import {
  CostBearer,
  DiscountType,
  PriceSource,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import {
  lineDiscountFields,
  linePriceFields,
  priceParts,
  type LinePriceFields,
} from '../parts-pricing/parts-pricing.load.js';
import { repriceLines } from '../parts-pricing/reprice-lines.js';
import type { SubmittedLineItem } from './workshop-task-line-items.helpers.js';
import type { DeductionColumns } from './workshop-deduction-line.js';
import { resolveWorkshopLineItemType } from './workshop-line-item-type.helpers.js';
import { orderPayerOf } from '../invoices/payer/order-payer.js';
import {
  changesDiscount,
  lineDiscountResponseFields,
} from './workshop-line-discount.js';

export type PricedSubmittedLine = SubmittedLineItem & {
  reason?: LinePriceFields;
  /** AUT-4378: reason and account of a deduction line. */
  deduction?: DeductionColumns;
};

type TaskScope = { tenantId: string; siteId: string; taskId: string };

const isPart = (item: SubmittedLineItem) =>
  resolveWorkshopLineItemType(item.type) === WorkshopLineItemType.PART;

const wantsServerPrice = (item: SubmittedLineItem) =>
  !item.id &&
  isPart(item) &&
  !!item.catalogItemId &&
  !!item.priceSource &&
  item.priceSource !== PriceSource.MANUAL;

async function loadPricingTask(tx: Prisma.TransactionClient, scope: TaskScope) {
  return tx.workshopTask.findFirstOrThrow({
    where: {
      id: scope.taskId,
      tenant_id: scope.tenantId,
      workshop_order: { site_id: scope.siteId },
    },
    select: {
      cost_bearer: true,
      workshop_order: {
        select: {
          customer_id: true,
          bill_to_customer_id: true,
          vehicle_id: true,
        },
      },
    },
  });
}

function groupByBearer(
  items: SubmittedLineItem[],
  taskBearer: CostBearer | null,
): Map<CostBearer, SubmittedLineItem[]> {
  const byBearer = new Map<CostBearer, SubmittedLineItem[]>();
  for (const item of items) {
    const bearer = item.costBearer ?? taskBearer ?? CostBearer.CUSTOMER;
    byBearer.set(bearer, [...(byBearer.get(bearer) ?? []), item]);
  }
  return byBearer;
}

/** Server prices for the new part lines that are not manual, per cost bearer. */
async function priceByBearer(
  tx: Prisma.TransactionClient,
  scope: TaskScope,
  items: SubmittedLineItem[],
): Promise<Map<SubmittedLineItem, PricedSubmittedLine>> {
  const priced = new Map<SubmittedLineItem, PricedSubmittedLine>();
  if (items.length === 0) return priced;
  const task = await loadPricingTask(tx, scope);
  const order = task.workshop_order;
  for (const [costBearer, group] of groupByBearer(items, task.cost_bearer)) {
    const lines = await repriceLines(
      tx,
      scope.tenantId,
      {
        customerId: orderPayerOf(order).customerId,
        siteId: scope.siteId,
        vehicleId: order.vehicle_id,
        costBearer,
      },
      group.map((item) => ({
        item,
        catalog_item_id: item.catalogItemId,
        price_source: item.priceSource,
        unit_price: item.unitPrice,
        line_discount_value: item.lineDiscountPercent,
      })),
    );
    for (const line of lines) {
      priced.set(line.item, {
        ...line.item,
        unitPrice: line.unit_price,
        // The server price is net; a gross price of the client would contradict it.
        grossUnitPrice: undefined,
        // AUT-3889: a EUR discount the user typed wins over the price group's percent.
        lineDiscountPercent: line.item.lineDiscountAmount
          ? undefined
          : (line.line_discount_value ?? undefined),
        reason: line.reason,
      });
    }
  }
  return priced;
}

/** AUT-4354: the submitted lines with the server's price on new part lines, and why each new part line got it. */
export async function priceNewTaskLines(
  tx: Prisma.TransactionClient,
  scope: TaskScope,
  items: SubmittedLineItem[],
): Promise<PricedSubmittedLine[]> {
  const priced = await priceByBearer(tx, scope, items.filter(wantsServerPrice));
  return items.map(
    (item) =>
      priced.get(item) ??
      (!item.id && isPart(item)
        ? { ...item, reason: linePriceFields() }
        : item),
  );
}

type StoredPriceLine = {
  id: string;
  type?: WorkshopLineItemType;
  unit_price: Prisma.Decimal;
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | null;
  price_source?: PriceSource | null;
  priced_at?: Date | null;
};

function editedByHand(
  stored: StoredPriceLine,
  item: SubmittedLineItem | undefined,
): boolean {
  if (!item) return false;
  // AUT-4749: a labor rate typed by hand stays, also on a line ACP never priced (new or imported).
  if (stored.type !== WorkshopLineItemType.LABOR || stored.priced_at) {
    if (!stored.price_source || stored.price_source === 'MANUAL') return false;
  }
  return (
    changesDiscount(stored, item) || !stored.unit_price.equals(item.unitPrice)
  );
}

/** An edited price or discount makes the line manual. */
export async function markEditedLinesManual(
  tx: Prisma.TransactionClient,
  tenantId: string,
  stored: StoredPriceLine[],
  items: SubmittedLineItem[],
): Promise<void> {
  const submitted = new Map(items.map((item) => [item.id, item]));
  const ids = stored
    .filter((line) => editedByHand(line, submitted.get(line.id)))
    .map((line) => line.id);
  if (ids.length === 0) return;
  await tx.workshopTaskLineItem.updateMany({
    where: { tenant_id: tenantId, id: { in: ids } },
    data: linePriceFields(),
  });
}

/**
 * The server's own price for a part line it creates itself (part request, mechanic, catalog hit): the columns to
 * store. `taskId` gives the cost bearer; without it the line is the customer's.
 */
export async function orderPartPriceColumns(
  tx: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    siteId: string | null;
    orderId: string;
    taskId?: string;
  },
  catalogItemId: string,
) {
  const order = await tx.workshopOrder.findFirst({
    where: {
      id: scope.orderId,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
    },
    select: {
      customer_id: true,
      bill_to_customer_id: true,
      vehicle_id: true,
      site_id: true,
      tasks: {
        where: { id: scope.taskId ?? '' },
        select: { cost_bearer: true },
      },
    },
  });
  const prices = await priceParts(
    tx,
    scope.tenantId,
    {
      customerId: order ? orderPayerOf(order).customerId : null,
      siteId: order?.site_id,
      vehicleId: order?.vehicle_id,
      costBearer: order?.tasks[0]?.cost_bearer,
    },
    [catalogItemId],
  );
  const price = prices.get(catalogItemId);
  return {
    unit_price: price?.unitPrice ?? new Prisma.Decimal(0),
    ...lineDiscountFields(price),
    ...linePriceFields(price),
  };
}

/** AUT-4354: discount and price reason of a line as the order response shows them; absent when not stored. */
export function linePriceResponseFields(line: {
  line_discount_type?: DiscountType | null;
  line_discount_value?: Prisma.Decimal | null;
  price_source?: PriceSource | null;
  price_group_code?: string | null;
  price_rule_name?: string | null;
}) {
  return {
    ...lineDiscountResponseFields(line),
    ...(line.price_source
      ? {
          priceSource: line.price_source,
          priceGroupCode: line.price_group_code ?? null,
          ...(line.price_rule_name
            ? { priceRuleName: line.price_rule_name }
            : {}),
        }
      : {}),
  };
}
