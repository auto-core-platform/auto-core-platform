import { createHash } from 'node:crypto';
import {
  CostBearer,
  PriceSource,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
  type DiscountType,
} from '@prisma/client';
import { discountedLineNet } from '../invoices/line-net.js';
import type { LinePriceFields } from '../parts-pricing/parts-pricing.load.js';

/** AUT-4749: the price columns a payer change can touch; undo restores exactly these. */
export type LinePriceState = {
  unit_price: Prisma.Decimal;
  gross_unit_price: Prisma.Decimal | null;
  line_discount_type: DiscountType | null;
  line_discount_value: Prisma.Decimal | null;
  price_source: PriceSource | null;
  price_group_code: string | null;
  price_rule_id: string | null;
  price_rule_name: string | null;
  priced_at: Date | null;
};

export type PayerPriceLine = LinePriceState & {
  id: string;
  type: WorkshopLineItemType;
  item_no: string;
  description: string;
  quantity: Prisma.Decimal;
  catalog_item_id: string | null;
  labor_operation_id: string | null;
  labor_category_id: string | null;
  package_group_id: string | null;
  package_version_id: string | null;
  standard_fee_id: string | null;
  deduction_reason: string | null;
  linked_line_id: string | null;
  line_kind: string | null;
  is_fixed_price: boolean;
  free_of_charge: boolean | null;
  cost_bearer: CostBearer | null;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
};

/** What the new payer would pay for a line. */
export type NewLinePrice = Pick<
  LinePriceState,
  | 'unit_price'
  | 'gross_unit_price'
  | 'line_discount_type'
  | 'line_discount_value'
> & { reason: LinePriceFields };

export type PlannedLine = {
  line: PayerPriceLine;
  next: NewLinePrice;
  /** Entered by hand: stays unless the user asks to recalculate it. */
  manual: boolean;
};

/** Lines whose price follows the payer; fixed, package, fee, deposit, deduction and own-payer lines never. */
export function followsPayer(line: PayerPriceLine): boolean {
  const priced =
    line.type === WorkshopLineItemType.LABOR ||
    (line.type === WorkshopLineItemType.PART && !!line.catalog_item_id);
  return (
    priced &&
    !line.cost_bearer &&
    !line.package_group_id &&
    !line.package_version_id &&
    !line.standard_fee_id &&
    !line.deduction_reason &&
    !line.linked_line_id &&
    !line.line_kind?.includes('DEPOSIT') &&
    !line.is_fixed_price &&
    !line.free_of_charge &&
    line.price_source !== PriceSource.PACKAGE &&
    line.part_execution_status !== WorkshopPartLineExecutionStatus.CANCELLED
  );
}

const sameAmount = (
  a: Prisma.Decimal | null | undefined,
  b: Prisma.Decimal | null | undefined,
) => new Prisma.Decimal(a ?? 0).equals(b ?? 0);

export function priceDiffers(
  line: LinePriceState,
  next: NewLinePrice,
): boolean {
  return (
    !sameAmount(line.unit_price, next.unit_price) ||
    !sameAmount(line.line_discount_value, next.line_discount_value) ||
    (!!next.line_discount_value &&
      line.line_discount_type !== next.line_discount_type)
  );
}

export function planLines(
  lines: PayerPriceLine[],
  prices: Map<string, NewLinePrice>,
): PlannedLine[] {
  return lines.flatMap((line) => {
    const next = prices.get(line.id);
    return next && priceDiffers(line, next)
      ? [{ line, next, manual: line.price_source === PriceSource.MANUAL }]
      : [];
  });
}

const netOf = (
  line: PayerPriceLine,
  price: Pick<
    NewLinePrice,
    'unit_price' | 'line_discount_type' | 'line_discount_value'
  >,
) =>
  line.part_execution_status === WorkshopPartLineExecutionStatus.CANCELLED
    ? new Prisma.Decimal(0)
    : discountedLineNet({
        quantity: line.quantity,
        unit_price: price.unit_price,
        line_discount_type: price.line_discount_type,
        line_discount_value: price.line_discount_value,
      });

/** Net of the whole task before and after; hand-entered lines count as recalculated only when asked. */
export function taskTotals(
  lines: PayerPriceLine[],
  planned: PlannedLine[],
  recalculateManual = false,
) {
  const changes = new Map(
    planned
      .filter((entry) => recalculateManual || !entry.manual)
      .map((entry) => [entry.line.id, entry.next]),
  );
  const sum = (next: boolean) =>
    lines
      .reduce(
        (total, line) =>
          total.add(netOf(line, (next && changes.get(line.id)) || line)),
        new Prisma.Decimal(0),
      )
      .toDecimalPlaces(2)
      .toFixed(2);
  return { oldTotal: sum(false), newTotal: sum(true) };
}

/** Fingerprint of what the user was shown: any change to payer, lines or new prices makes it stale. */
export function planStateHash(input: {
  costBearer: CostBearer;
  payerCustomerId: string | null;
  lineItemsVersion: number;
  planned: PlannedLine[];
}): string {
  const value = JSON.stringify([
    input.costBearer,
    input.payerCustomerId,
    input.lineItemsVersion,
    input.planned
      .map((entry) => [
        entry.line.id,
        entry.line.unit_price.toString(),
        String(entry.line.line_discount_value ?? ''),
        entry.next.unit_price.toString(),
        String(entry.next.line_discount_value ?? ''),
        entry.manual,
      ])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  ]);
  return createHash('sha256').update(value).digest('hex');
}

export type PriceChoice = 'NEW' | 'KEEP';

/** A kept labor price counts as decided (`priced_at`), so invoicing does not price the line again. */
function keptSource(line: PayerPriceLine): Partial<LinePriceState> | null {
  return line.type === WorkshopLineItemType.LABOR && !line.priced_at
    ? {
        price_source: line.price_source ?? PriceSource.COMMON_PRICE,
        priced_at: new Date(),
      }
    : null;
}

function newColumns(entry: PlannedLine): Partial<LinePriceState> {
  const { reason, ...price } = entry.next;
  return { ...price, ...reason };
}

/**
 * The columns to write per line. Without a choice (other API clients) parts keep their price and labor follows
 * the payer, as invoicing did before; a server-set labor rate never stays behind from the old payer.
 */
export function columnsForChoice(
  planned: PlannedLine[],
  input: {
    choice?: PriceChoice;
    recalculateManual?: boolean;
    paidByThirdParty: boolean;
  },
): Map<string, Partial<LinePriceState>> {
  const writes = new Map<string, Partial<LinePriceState>>();
  for (const entry of planned) {
    const { line, manual } = entry;
    let columns: Partial<LinePriceState> | null = null;
    if (input.choice === 'NEW') {
      columns =
        !manual || input.recalculateManual
          ? newColumns(entry)
          : keptSource(line);
    } else if (input.choice === 'KEEP') {
      columns = keptSource(line);
    } else if (
      line.type === WorkshopLineItemType.LABOR &&
      !manual &&
      (input.paidByThirdParty || !!line.priced_at)
    ) {
      columns = newColumns(entry);
    }
    if (columns) writes.set(line.id, columns);
  }
  return writes;
}
