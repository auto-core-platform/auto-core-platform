import { ConflictException } from '@nestjs/common';
import {
  InvoiceLineKind,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { laborLineHours } from '../common/labor/labor-line-hours.js';

export const WORKSHOP_STOCK_PREP_PART_COST_MISSING =
  'WORKSHOP_STOCK_PREP_PART_COST_MISSING';
export const WORKSHOP_STOCK_PREP_LABOR_RATE_MISSING =
  'WORKSHOP_STOCK_PREP_LABOR_RATE_MISSING';
export const WORKSHOP_STOCK_PREP_FEE_COST_MISSING =
  'WORKSHOP_STOCK_PREP_FEE_COST_MISSING';

const MAX_NAMED_LINES = 5;

/** "Brakes, Polish (+2)": the lines a user has to fix, without repeating a name. */
export function namedLines(names: readonly string[]): string {
  const unique = [...new Set(names)];
  const rest = unique.length - MAX_NAMED_LINES;
  const shown = unique.slice(0, MAX_NAMED_LINES).join(', ');
  return rest > 0 ? `${shown} (+${rest})` : shown;
}

export function partCostMissing(names: readonly string[]): ConflictException {
  return new ConflictException({
    code: WORKSHOP_STOCK_PREP_PART_COST_MISSING,
    message:
      'Cannot complete STOCK_PREP while a consumed part has no cost basis.',
    lines: namedLines(names),
  });
}

export function laborRateMissing(names: readonly string[]): ConflictException {
  return new ConflictException({
    code: WORKSHOP_STOCK_PREP_LABOR_RATE_MISSING,
    message:
      'Cannot complete STOCK_PREP while labor has no internal cost rate.',
    lines: namedLines(names),
  });
}

export type StockPrepFeeLine = {
  id: string;
  type: WorkshopLineItemType;
  description: string;
  quantity: Prisma.Decimal;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
  deduction_reason: string | null;
  line_kind: InvoiceLineKind | null;
  stock_prep_cost: Prisma.Decimal | null;
  cost_price_est: Prisma.Decimal | null;
  catalog_item?: { cost_price: Prisma.Decimal | null } | null;
};

/** A fee line that costs the car something: not a deduction, a core charge or a deposit. */
function isFeeCostLine(line: StockPrepFeeLine): boolean {
  return (
    line.type === WorkshopLineItemType.FEE &&
    line.part_execution_status !== WorkshopPartLineExecutionStatus.CANCELLED &&
    !line.deduction_reason &&
    (!line.line_kind || line.line_kind === InvoiceLineKind.STANDARD)
  );
}

/**
 * The cost of the whole line: the one entered for it, else its purchase price times the quantity. Null while
 * unknown: a purchase price of 0 is not a confirmed cost.
 */
function feeLineCost(line: StockPrepFeeLine): Prisma.Decimal | null {
  if (line.stock_prep_cost) return line.stock_prep_cost;
  const unitCost = line.catalog_item?.cost_price ?? line.cost_price_est;
  return unitCost?.gt(0)
    ? unitCost.mul(line.quantity).toDecimalPlaces(2)
    : null;
}

export function feeLinesWithoutCost<T extends StockPrepFeeLine>(
  lines: readonly T[],
): T[] {
  return lines.filter(
    (line) => isFeeCostLine(line) && feeLineCost(line) === null,
  );
}

/** What each fee line adds to the car (AUT-4682). Throws while a fee line has no cost. */
export function resolveFeeCosts(
  lines: readonly StockPrepFeeLine[],
): Array<{ description: string; cost: Prisma.Decimal }> {
  const missing = feeLinesWithoutCost(lines);
  if (missing.length > 0) {
    throw new ConflictException({
      code: WORKSHOP_STOCK_PREP_FEE_COST_MISSING,
      message: 'Cannot complete STOCK_PREP while a fee line has no cost.',
      lines: namedLines(missing.map((line) => line.description)),
    });
  }
  return lines.filter(isFeeCostLine).flatMap((line) => {
    const cost = feeLineCost(line)!;
    return cost.gt(0) ? [{ description: line.description, cost }] : [];
  });
}

export type StockPrepLaborLine = {
  id: string;
  description: string;
  internal_cost_rate: Prisma.Decimal | null;
  labor_operation_id: string | null;
  labor_category_id: string | null;
};

/**
 * Cost of the consumption rows of an order: an issue has a negative quantity, its undo a positive one that takes it
 * back (AUT-4681). Every row must have a cost basis.
 */
export function stockPrepPartsCost(
  consumption: ReadonlyArray<{
    quantity: Prisma.Decimal;
    cost_basis: Prisma.Decimal | null;
  }>,
): Prisma.Decimal {
  return consumption.reduce(
    (sum, entry) => sum.sub(entry.quantity.mul(entry.cost_basis!)),
    new Prisma.Decimal(0),
  );
}

/** Cost of rated labor lines: the actual hours, else the hours of the line. */
export function stockPrepLaborCost(
  lines: ReadonlyArray<
    Parameters<typeof laborLineHours>[0] & {
      actual_hours: Prisma.Decimal | null;
      internal_cost_rate: Prisma.Decimal;
    }
  >,
): Prisma.Decimal {
  return lines.reduce(
    (sum, line) =>
      sum.add(
        (line.actual_hours ?? laborLineHours(line)).mul(
          line.internal_cost_rate,
        ),
      ),
    new Prisma.Decimal(0),
  );
}

type DefaultRates = {
  operations: Map<string, Prisma.Decimal | null>;
  categories: Map<string, Prisma.Decimal | null>;
  /** Default labor category of the tenant: the rate of a free line. */
  freeLineRate: Prisma.Decimal | null;
};

async function loadDefaultRates(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lines: readonly StockPrepLaborLine[],
): Promise<DefaultRates> {
  const operationIds = lines.flatMap((line) => line.labor_operation_id ?? []);
  const [operations, settings] = await Promise.all([
    tx.laborOperation.findMany({
      where: { tenant_id: tenantId, id: { in: operationIds } },
      select: {
        id: true,
        internal_cost: true,
        category: { select: { default_internal_cost_rate: true } },
      },
    }),
    tx.catalogProviderSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { default_labor_category_id: true },
    }),
  ]);
  const freeCategoryId = settings?.default_labor_category_id ?? null;
  const categoryIds = [
    ...lines.flatMap((line) => line.labor_category_id ?? []),
    ...(freeCategoryId ? [freeCategoryId] : []),
  ];
  const categories = await tx.laborCategory.findMany({
    where: { tenant_id: tenantId, id: { in: categoryIds } },
    select: { id: true, default_internal_cost_rate: true },
  });
  const byCategory = new Map(
    categories.map((row) => [row.id, row.default_internal_cost_rate]),
  );
  return {
    operations: new Map(
      operations.map((row) => [
        row.id,
        row.internal_cost ?? row.category?.default_internal_cost_rate ?? null,
      ]),
    ),
    categories: byCategory,
    freeLineRate: freeCategoryId
      ? (byCategory.get(freeCategoryId) ?? null)
      : null,
  };
}

function defaultRateOf(
  line: StockPrepLaborLine,
  rates: DefaultRates,
): Prisma.Decimal | null {
  const operationRate = line.labor_operation_id
    ? rates.operations.get(line.labor_operation_id)
    : null;
  const categoryRate = line.labor_category_id
    ? rates.categories.get(line.labor_category_id)
    : null;
  const isFreeLine = !line.labor_operation_id && !line.labor_category_id;
  return (
    operationRate ?? categoryRate ?? (isFreeLine ? rates.freeLineRate : null)
  );
}

/**
 * Every labor line with its internal cost rate. A line without one takes the current default of its operation or
 * category (a free line: of the tenant's default labor category), so a rate entered later completes the order.
 * The taken rate is stored on the line. Throws when a line still has none.
 */
export async function resolveLaborCostRates<T extends StockPrepLaborLine>(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lines: readonly T[],
): Promise<Array<T & { internal_cost_rate: Prisma.Decimal }>> {
  const unrated = lines.filter((line) => line.internal_cost_rate === null);
  const rates = unrated.length
    ? await loadDefaultRates(tx, tenantId, unrated)
    : null;
  const resolved = lines.map((line) => ({
    ...line,
    internal_cost_rate:
      line.internal_cost_rate ?? (rates ? defaultRateOf(line, rates) : null),
  }));
  const missing = resolved.filter((line) => line.internal_cost_rate === null);
  if (missing.length > 0) {
    throw laborRateMissing(missing.map((line) => line.description));
  }
  await Promise.all(
    resolved
      .filter((line) => unrated.some((source) => source.id === line.id))
      .map((line) =>
        tx.workshopTaskLineItem.updateMany({
          where: { id: line.id, tenant_id: tenantId },
          data: { internal_cost_rate: line.internal_cost_rate },
        }),
      ),
  );
  return resolved as Array<T & { internal_cost_rate: Prisma.Decimal }>;
}
