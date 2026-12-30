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
import { customerRates } from './workshop-payer-prices.load.js';

export type PricedSubmittedLine = SubmittedLineItem & {
  /** `priced_at` null: a typed labor rate that invoicing may still replace with a payer's rate. */
  reason?: Omit<LinePriceFields, 'priced_at'> & { priced_at: Date | null };
  /** AUT-4378: reason and account of a deduction line. */
  deduction?: DeductionColumns;
};

type TaskScope = { tenantId: string; siteId: string; taskId: string };

const isPart = (item: SubmittedLineItem) =>
  resolveWorkshopLineItemType(item.type) === WorkshopLineItemType.PART;

const wantsServerPrice = (item: SubmittedLineItem) =>
  !item.id &&
  !item.isFreeOfCharge &&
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
          scheduled_start_at: true,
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
  const typed = await typedLaborLines(tx, scope, items);
  return items.map((item) => {
    const price = priced.get(item);
    if (price) return price;
    if (!item.id && isPart(item)) return { ...item, reason: linePriceFields() };
    // Unpriced (`priced_at` null) on purpose: invoicing and the rate sync still apply a payer's rate.
    return typed.has(item)
      ? { ...item, reason: { ...linePriceFields(), priced_at: null } }
      : item;
  });
}

const isNewHourlyLabor = (item: SubmittedLineItem) =>
  !item.id &&
  resolveWorkshopLineItemType(item.type) === WorkshopLineItemType.LABOR &&
  !item.priceSource &&
  !item.isFixedPrice &&
  !item.isFreeOfCharge &&
  !item.standardFeeId;

/**
 * AUT-4749: a new labor line whose rate is not the customer's rate (price group, else operation or category) was
 * typed by hand, so a payer change leaves it unless the user ticks it.
 */
async function typedLaborLines(
  tx: Prisma.TransactionClient,
  scope: TaskScope,
  items: SubmittedLineItem[],
): Promise<Set<SubmittedLineItem>> {
  const labor = items.filter(isNewHourlyLabor);
  if (labor.length === 0) return new Set();
  const task = await loadPricingTask(tx, scope);
  const operations = await tx.laborOperation.findMany({
    where: {
      tenant_id: scope.tenantId,
      id: {
        in: labor.flatMap((item) => item.laborOperationId ?? []),
      },
    },
    select: { id: true, category_id: true },
  });
  const categoryOf = new Map(operations.map((o) => [o.id, o.category_id]));
  const lines = labor.map((item) => ({
    item,
    labor_operation_id: item.laborOperationId ?? null,
    labor_category_id: categoryOf.get(item.laborOperationId ?? '') ?? null,
  }));
  // The quick entry proposes the rate of the service date; API clients may mean today's.
  const dates = [new Date(), task.workshop_order.scheduled_start_at];
  const rates: Awaited<ReturnType<typeof customerRates>>[] = [];
  for (const date of dates) {
    if (date) rates.push(await customerRates(tx, scope, task, lines, date));
  }
  return new Set(
    lines
      .filter(
        (line) =>
          !rates.some((rateOf) => rateOf(line)?.equals(line.item.unitPrice)),
      )
      .map((line) => line.item),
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
