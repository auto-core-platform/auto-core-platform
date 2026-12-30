import {
  CostBearer,
  Prisma,
  PriceSource,
  WorkshopEstimateStatus,
  WorkshopLineItemType,
} from '@prisma/client';
import {
  toIsoDate,
  validRateSelect,
} from '../labor/labor-price-group-rate.helpers.js';
import { orderPayerOf } from '../invoices/payer/order-payer.js';
import {
  customerRateSelect,
  laborRateOf,
  loadPayerBook,
  PAID_BY_THIRD_PARTY,
} from '../invoices/payer/third-party-payer.js';
import {
  lineDiscountFields,
  linePriceFields,
  priceParts,
} from '../parts-pricing/parts-pricing.load.js';
import {
  followsPayer,
  type NewLinePrice,
  type PayerPriceLine,
} from './workshop-payer-prices.plan.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import { WORKSHOP_LINE_ITEM_ORDER } from './workshop-line-item-order.js';

export const PAYER_CHANGE_AUDIT_SOURCE = 'workshop-payer-change';

export type TaskPriceScope = {
  tenantId: string;
  siteId: string;
  orderId: string;
  taskId: string;
};

export type PayerTarget = {
  costBearer: CostBearer;
  payerCustomerId: string | null;
  /** Recall and approved work: the manufacturer pays, whatever warranty runs on the car. */
  fromSettings?: boolean;
};

export async function loadPricedTask(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
) {
  return tx.workshopTask.findFirst({
    where: {
      id: scope.taskId,
      tenant_id: scope.tenantId,
      workshop_order_id: scope.orderId,
      workshop_order: { site_id: scope.siteId },
    },
    select: {
      cost_bearer: true,
      payer_customer_id: true,
      from_recall: true,
      line_items_version: true,
      warranty_claim_id: true,
      payer_customer: {
        select: { company_name: true, first_name: true, last_name: true },
      },
      workshop_order: {
        select: {
          customer_id: true,
          bill_to_customer_id: true,
          vehicle_id: true,
          vehicle: { select: { make_brand_id: true } },
        },
      },
      line_items: {
        orderBy: WORKSHOP_LINE_ITEM_ORDER,
        select: {
          id: true,
          type: true,
          item_no: true,
          description: true,
          quantity: true,
          unit_price: true,
          gross_unit_price: true,
          line_discount_type: true,
          line_discount_value: true,
          price_source: true,
          price_group_code: true,
          price_rule_id: true,
          price_rule_name: true,
          priced_at: true,
          catalog_item_id: true,
          labor_operation_id: true,
          labor_category_id: true,
          package_group_id: true,
          package_version_id: true,
          standard_fee_id: true,
          deduction_reason: true,
          linked_line_id: true,
          line_kind: true,
          is_fixed_price: true,
          free_of_charge: true,
          cost_bearer: true,
          customer_share_pct: true,
          part_execution_status: true,
        },
      },
    },
  });
}

export type PricedTask = NonNullable<
  Awaited<ReturnType<typeof loadPricedTask>>
>;

/**
 * Hourly rate of the warranty or goodwill payer; null = none, the line keeps its rate. Internal work has no payer
 * (and no invoice), so it keeps its rate too.
 */
async function payerRate(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  task: PricedTask,
  target: PayerTarget,
): Promise<Prisma.Decimal | null> {
  if (!PAID_BY_THIRD_PARTY.includes(target.costBearer)) return null;
  const book = await loadPayerBook(
    tx,
    {
      tenantId: scope.tenantId,
      siteId: scope.siteId,
      vehicleId: task.workshop_order.vehicle_id,
      brandId: task.workshop_order.vehicle?.make_brand_id ?? null,
    },
    target.payerCustomerId ? [target.payerCustomerId] : [],
  );
  return book.resolve(
    target.costBearer,
    target.payerCustomerId,
    target.fromSettings ?? task.from_recall,
  ).laborHourlyRate;
}

type RatedLine = {
  labor_operation_id: string | null;
  labor_category_id: string | null;
};

/** The customer's rate group, otherwise the operation's (or category's) rate. */
export async function customerRates(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string },
  task: {
    workshop_order: Parameters<typeof orderPayerOf>[0];
  },
  lines: RatedLine[],
  date = new Date(),
): Promise<(line: RatedLine) => Prisma.Decimal | null> {
  const customerId = orderPayerOf(task.workshop_order).customerId;
  const customer = customerId
    ? await tx.customer.findFirst({
        where: { id: customerId, tenant_id: scope.tenantId },
        select: {
          labor_price_group: {
            select: {
              ...customerRateSelect().labor_price_group.select,
              rates: validRateSelect(toIsoDate(date)),
            },
          },
        },
      })
    : null;
  const groupRate = laborRateOf(customer?.labor_price_group ?? null);
  if (groupRate) return () => groupRate;
  const ids = (values: Array<string | null>) =>
    values.filter((id): id is string => !!id);
  const [operations, categories] = await Promise.all([
    tx.laborOperation.findMany({
      where: {
        tenant_id: scope.tenantId,
        id: { in: ids(lines.map((line) => line.labor_operation_id)) },
      },
      select: { id: true, hourly_rate: true },
    }),
    tx.laborCategory.findMany({
      where: {
        tenant_id: scope.tenantId,
        id: { in: ids(lines.map((line) => line.labor_category_id)) },
      },
      select: { id: true, default_hourly_rate: true },
    }),
  ]);
  const byOperation = new Map(operations.map((o) => [o.id, o.hourly_rate]));
  const byCategory = new Map(
    categories.map((c) => [c.id, c.default_hourly_rate]),
  );
  return (line) =>
    byOperation.get(line.labor_operation_id ?? '') ??
    byCategory.get(line.labor_category_id ?? '') ??
    null;
}

type FormerPrices = Array<{
  id: string;
  unit_price: string;
  /** Entered by hand: it wins over the customer's current rate on the way back. */
  typed?: boolean;
}>;

/** What a payer change or the rate sync noted in the history: the prices lines had before a payer's rate. */
export type PriceHistory = {
  undo_snapshot?: {
    task_id: string;
    before: { cost_bearer: CostBearer };
    lines: Array<{
      id: string;
      before: { unit_price: string; price_source?: PriceSource | null };
    }>;
  };
  shop_rates?: { task_id: string; lines: FormerPrices };
};

function customerPricesOf(entry: PriceHistory, taskId: string): FormerPrices {
  const { undo_snapshot: change, shop_rates: sync } = entry;
  if (sync) return sync.task_id === taskId ? sync.lines : [];
  if (change?.task_id !== taskId) return [];
  if (change.before.cost_bearer !== CostBearer.CUSTOMER) return [];
  return change.lines.map((line) => ({
    id: line.id,
    unit_price: line.before.unit_price,
    typed: line.before.price_source === PriceSource.MANUAL,
  }));
}

/** The customer price a line had before a payer's rate replaced it. */
async function lastCustomerPrices(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
): Promise<Map<string, { rate: Prisma.Decimal; typed: boolean }>> {
  const rows = await tx.auditLog.findMany({
    where: {
      tenant_id: scope.tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: scope.orderId,
      source: PAYER_CHANGE_AUDIT_SOURCE,
    },
    orderBy: { occurred_at: 'asc' },
    select: { after: true },
  });
  return new Map(
    rows
      .flatMap((row) =>
        customerPricesOf((row.after ?? {}) as PriceHistory, scope.taskId),
      )
      .map((line) => [
        line.id,
        { rate: new Prisma.Decimal(line.unit_price), typed: !!line.typed },
      ]),
  );
}

async function laborPrices(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  task: PricedTask,
  target: PayerTarget,
  lines: PayerPriceLine[],
  now: Date,
): Promise<Array<[string, NewLinePrice]>> {
  if (lines.length === 0) return [];
  const forCustomer = target.costBearer === CostBearer.CUSTOMER;
  let rateOf: (line: PayerPriceLine) => Prisma.Decimal | null;
  let typed: (line: PayerPriceLine) => boolean = () => false;
  if (forCustomer) {
    const current = await customerRates(tx, scope, task, lines);
    const former = await lastCustomerPrices(tx, scope);
    typed = (line) => !!former.get(line.id)?.typed;
    rateOf = (line) =>
      (typed(line) ? null : current(line)) ?? former.get(line.id)?.rate ?? null;
  } else {
    const rate = await payerRate(tx, scope, task, target);
    rateOf = () => rate;
  }
  const sourceOf = (line: PayerPriceLine) => {
    if (!forCustomer) return 'GROUP_RULE';
    return typed(line) ? 'MANUAL' : 'COMMON_PRICE';
  };
  return lines.flatMap((line) => {
    const rate = rateOf(line);
    return rate
      ? [
          [
            line.id,
            {
              unit_price: rate,
              gross_unit_price: null,
              line_discount_type: line.line_discount_type,
              line_discount_value: line.line_discount_value,
              reason: linePriceFields(
                {
                  source: sourceOf(line),
                  groupCode: null,
                  ruleId: null,
                  ruleName: null,
                },
                now,
              ),
            },
          ] as [string, NewLinePrice],
        ]
      : [];
  });
}

/** The same server pricing as for a new part line of this payer. */
async function partPrices(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  task: PricedTask,
  target: PayerTarget,
  lines: PayerPriceLine[],
  now: Date,
): Promise<Array<[string, NewLinePrice]>> {
  if (lines.length === 0) return [];
  const prices = await priceParts(
    tx,
    scope.tenantId,
    {
      customerId: orderPayerOf(task.workshop_order).customerId,
      siteId: scope.siteId,
      vehicleId: task.workshop_order.vehicle_id,
      costBearer: target.costBearer,
    },
    lines.map((line) => line.catalog_item_id!),
  );
  return lines.flatMap((line) => {
    const price = prices.get(line.catalog_item_id!);
    return price
      ? [
          [
            line.id,
            {
              unit_price: price.unitPrice,
              gross_unit_price: null,
              ...lineDiscountFields(price),
              reason: linePriceFields(price, now),
            },
          ] as [string, NewLinePrice],
        ]
      : [];
  });
}

/** Back to the customer: the price of the approved estimate wins, so the agreed price is billed. */
async function approvedPrices(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  lines: PayerPriceLine[],
  now: Date,
): Promise<Array<[string, NewLinePrice]>> {
  const version = await tx.workshopEstimateVersion.findFirst({
    where: {
      tenant_id: scope.tenantId,
      status: WorkshopEstimateStatus.APPROVED,
      estimate: { workshop_order_id: scope.orderId },
    },
    orderBy: { version: 'desc' },
    select: { snapshot: true },
  });
  const snapshot = version?.snapshot as WorkshopEstimateSnapshot | null;
  const approved = new Map(
    (snapshot?.lines ?? []).map((line) => [line.source_line_id, line]),
  );
  return lines.flatMap((line) => {
    const agreed = approved.get(line.id);
    if (!agreed) return [];
    const discount = agreed.discount_percent
      ? new Prisma.Decimal(agreed.discount_percent)
      : null;
    return [
      [
        line.id,
        {
          unit_price: new Prisma.Decimal(agreed.unit_price),
          gross_unit_price: agreed.gross_unit_price
            ? new Prisma.Decimal(agreed.gross_unit_price)
            : null,
          line_discount_type: discount ? 'PERCENTAGE' : null,
          line_discount_value: discount,
          reason: linePriceFields(
            {
              source: 'COMMON_PRICE',
              groupCode: null,
              ruleId: null,
              ruleName: null,
            },
            now,
          ),
        },
      ] as [string, NewLinePrice],
    ];
  });
}

/** New prices of the lines that follow the payer, for the given target. */
export async function loadNewPrices(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  task: PricedTask,
  target: PayerTarget,
  lines: PayerPriceLine[] = task.line_items.filter(followsPayer),
): Promise<Map<string, NewLinePrice>> {
  const now = new Date();
  const of = (type: WorkshopLineItemType) =>
    lines.filter((line) => line.type === type);
  const [parts, labor] = [
    await partPrices(
      tx,
      scope,
      task,
      target,
      of(WorkshopLineItemType.PART),
      now,
    ),
    await laborPrices(
      tx,
      scope,
      task,
      target,
      of(WorkshopLineItemType.LABOR),
      now,
    ),
  ];
  const approved =
    target.costBearer === CostBearer.CUSTOMER && lines.length > 0
      ? await approvedPrices(tx, scope, lines, now)
      : [];
  return new Map([...parts, ...labor, ...approved]);
}
