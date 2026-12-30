import {
  CostBearer,
  DiscountType,
  PriceSource,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import { effectiveLineCostBearer } from '../invoices/invoice-split.helpers.js';
import { appliedFixedPrice } from '../labor/labor-resolve.helpers.js';
import type { ReplaceWorkshopTaskLineItemDto } from './dto/replace-workshop-task-line-items.dto.js';
import {
  collectEstimateSourceLines,
  ESTIMATE_SHOP_SUPPLIES_LINE_ID,
  type WorkshopEstimateLine,
} from './workshop-estimate-lines.helpers.js';

export const COPY_SOURCE_LINE_SELECT = {
  id: true,
  type: true,
  item_no: true,
  description: true,
  quantity: true,
  unit_price: true,
  gross_unit_price: true,
  line_discount_type: true,
  line_discount_value: true,
  tax_rate: true,
  part_execution_status: true,
  package_version_id: true,
  cost_bearer: true,
  customer_share_pct: true,
  price_source: true,
  catalog_item_id: true,
  labor_operation_id: true,
  labor_category_id: true,
  standard_aw: true,
  is_fixed_price: true,
  free_of_charge: true,
  standard_fee_id: true,
  deduction_reason: true,
  linked_line_id: true,
  standard_fee_auto: true,
} satisfies Prisma.WorkshopTaskLineItemSelect;

export type CopySourceLine = Prisma.WorkshopTaskLineItemGetPayload<{
  select: typeof COPY_SOURCE_LINE_SELECT;
}>;

export type CopySourceTask = {
  title: string;
  cost_bearer: Parameters<
    typeof collectEstimateSourceLines
  >[0][number]['cost_bearer'];
  line_items: CopySourceLine[];
};

/** A line of a sent version, as frozen in its snapshot. */
export type SnapshotCopyLine = Pick<
  WorkshopEstimateLine,
  | 'source_line_id'
  | 'type'
  | 'item_no'
  | 'description'
  | 'quantity'
  | 'unit_price'
  | 'is_free_of_charge'
>;

/** Current prices, keyed by the id the line points to. */
export type CurrentPrices = {
  operations: Map<
    string,
    {
      standard_aw: Prisma.Decimal;
      hourly_rate: Prisma.Decimal;
      fixed_price_net: Prisma.Decimal | null;
      fixed_price_follows_price_group: boolean;
    }
  >;
  categoryRates: Map<string, Prisma.Decimal>;
  feePrices: Map<string, Prisma.Decimal>;
  priceGroupRate: Prisma.Decimal | number | null;
};

export type CopyLine = {
  item: ReplaceWorkshopTaskLineItemDto;
  /** Net unit price after discount on the source. */
  previous: Prisma.Decimal;
};

export type CopyTask = { title: string; lines: CopyLine[] };

/** Open part requests are stored without a number; a new line needs one. */
const numbered = (itemNo: string) => itemNo || '-';

export function netAfterDiscount(
  unitPrice: Prisma.Decimal,
  line: Pick<
    CopySourceLine,
    'line_discount_type' | 'line_discount_value' | 'quantity'
  >,
): Prisma.Decimal {
  const discount = line.line_discount_value;
  // AUT-3889: a EUR discount is on the whole line, so each unit carries its share.
  if (discount && line.line_discount_type === DiscountType.FLAT_AMOUNT) {
    const perUnit = line.quantity.isZero() ? 0 : discount.div(line.quantity);
    return unitPrice.sub(perUnit).toDecimalPlaces(2);
  }
  return unitPrice
    .mul(new Prisma.Decimal(100).sub(discount ?? 0))
    .div(100)
    .toDecimalPlaces(2);
}

/**
 * Core charges come back with their part and automatic fees with their trigger; deductions belong to the source
 * customer. A package's negative rounding line cannot be entered again and is left out as well.
 */
function isCopyable(line: CopySourceLine): boolean {
  return (
    line.linked_line_id === null &&
    line.deduction_reason === null &&
    !line.standard_fee_auto &&
    !line.unit_price.isNegative() &&
    !line.gross_unit_price?.isNegative()
  );
}

/** Parts from the article list are priced again by the server for the new customer. */
function isServerPriced(line: CopySourceLine): boolean {
  return (
    !line.free_of_charge &&
    line.type === WorkshopLineItemType.PART &&
    line.catalog_item_id !== null &&
    line.price_source !== PriceSource.MANUAL &&
    line.package_version_id === null
  );
}

/** Today's price of a labor or fee line, or null when there is none to take. */
export function currentPriceOf(
  line: CopySourceLine,
  prices: CurrentPrices,
): Prisma.Decimal | null {
  if (line.package_version_id !== null || line.free_of_charge) return null;
  if (line.standard_fee_id) {
    return prices.feePrices.get(line.standard_fee_id) ?? null;
  }
  if (line.type !== WorkshopLineItemType.LABOR) return null;
  const operation = line.labor_operation_id
    ? prices.operations.get(line.labor_operation_id)
    : undefined;
  if (operation) {
    const fixed = appliedFixedPrice(operation, prices.priceGroupRate);
    // A switch between fixed price and time changes what the quantity counts.
    if ((fixed !== undefined) !== line.is_fixed_price) return null;
    return new Prisma.Decimal(
      fixed ?? prices.priceGroupRate ?? operation.hourly_rate,
    );
  }
  return (
    (line.labor_category_id
      ? prices.categoryRates.get(line.labor_category_id)
      : null) ?? null
  );
}

/** What a copy takes over as it is: the free mark (AUT-4775) and the catalog part. */
function copiedLineIdentity(line: CopySourceLine) {
  return {
    ...(line.free_of_charge ? { isFreeOfCharge: true } : {}),
    ...(line.catalog_item_id ? { catalogItemId: line.catalog_item_id } : {}),
  };
}

export function toItem(
  line: CopySourceLine,
  quantity: Prisma.Decimal,
  prices: CurrentPrices,
): ReplaceWorkshopTaskLineItemDto {
  const operationId =
    line.labor_operation_id && prices.operations.has(line.labor_operation_id)
      ? line.labor_operation_id
      : undefined;
  const feeId =
    line.standard_fee_id && prices.feePrices.has(line.standard_fee_id)
      ? line.standard_fee_id
      : undefined;
  const serverPriced = isServerPriced(line);
  const current = serverPriced ? null : currentPriceOf(line, prices);
  const keepGross = !serverPriced && current === null;
  return {
    type: line.type,
    itemNo: numbered(line.item_no),
    description: line.description,
    qty: quantity.toNumber(),
    unitPrice: (current ?? line.unit_price).toNumber(),
    ...(keepGross && line.gross_unit_price
      ? { grossUnitPrice: line.gross_unit_price.toNumber() }
      : {}),
    ...copiedLineIdentity(line),
    ...(serverPriced
      ? { priceSource: line.price_source ?? PriceSource.COMMON_PRICE }
      : {}),
    ...(line.type === WorkshopLineItemType.LABOR
      ? {
          laborOperationId: operationId,
          standardAw: line.standard_aw?.toNumber(),
          isFixedPrice: line.is_fixed_price || undefined,
        }
      : {}),
    ...(feeId ? { standardFeeId: feeId } : {}),
  };
}

/**
 * Positions and quantities of the estimate. A draft takes what it shows now; a sent version what it showed when it
 * went out. Discounts, cost bearers and notes of the source customer are left behind.
 */
export function buildCopyTasks(
  tasks: CopySourceTask[],
  snapshotLines: SnapshotCopyLine[] | null,
  prices: CurrentPrices,
): CopyTask[] {
  const sent = snapshotLines
    ? new Map(snapshotLines.map((line) => [line.source_line_id, line]))
    : null;
  const shown = new Set(
    sent ? sent.keys() : collectEstimateSourceLines(tasks).map((l) => l.id),
  );
  const copied = tasks
    .map((task) => ({
      title: task.title,
      lines: task.line_items
        .filter((line) => shown.has(line.id) && isCopyable(line))
        .map((line) => {
          // The snapshot holds only the customer's share of a goodwill line, at times as quantity 1 at the
          // amount: quantity and compared price come from the line itself.
          const frozen =
            effectiveLineCostBearer(task, line) === CostBearer.GOODWILL
              ? undefined
              : sent?.get(line.id);
          return {
            item: toItem(
              line,
              frozen ? new Prisma.Decimal(frozen.quantity) : line.quantity,
              prices,
            ),
            previous: netAfterDiscount(
              frozen ? new Prisma.Decimal(frozen.unit_price) : line.unit_price,
              line,
            ),
          };
        }),
    }))
    .filter((task) => task.lines.length > 0);
  const removed = removedSinceSending(tasks, snapshotLines ?? []);
  return removed.length > 0
    ? [...copied, { title: REMOVED_LINES_TASK_TITLE, lines: removed }]
    : copied;
}

const REMOVED_LINES_TASK_TITLE = 'Kostenvoranschlag';

/**
 * Positions of the sent version that left the order afterwards: copied as they were sent. A negative one is a
 * deduction of the source customer.
 */
function removedSinceSending(
  tasks: CopySourceTask[],
  snapshotLines: SnapshotCopyLine[],
): CopyLine[] {
  const onOrder = new Set(
    tasks.flatMap((task) => task.line_items.map((line) => line.id)),
  );
  return snapshotLines
    .filter(
      (line) =>
        line.source_line_id !== ESTIMATE_SHOP_SUPPLIES_LINE_ID &&
        Number(line.unit_price) >= 0 &&
        !onOrder.has(line.source_line_id),
    )
    .map((line) => ({
      item: {
        type: line.type,
        itemNo: numbered(line.item_no),
        description: line.description,
        qty: Number(line.quantity),
        unitPrice: Number(line.unit_price),
        ...(line.is_free_of_charge ? { isFreeOfCharge: true } : {}),
      },
      previous: new Prisma.Decimal(line.unit_price),
    }));
}
