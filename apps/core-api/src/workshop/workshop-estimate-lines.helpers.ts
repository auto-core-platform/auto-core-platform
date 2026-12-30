import {
  CostBearer,
  DiscountType,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  effectiveLineCostBearer,
  splitGoodwillLine,
} from '../invoices/invoice-split.helpers.js';
import { PACKAGE_TEXT_ITEM_NO } from '../labor/package/labor-package-expand.js';
import {
  resolveLineTaxRate,
  type LineTaxContext,
} from '../invoices/line-tax-rate.js';
import {
  halfUpTax,
  moneyString,
  quantityString,
  toMoney,
} from '../invoices/invoice-snapshot-v2.helpers.js';
import { discountedLineNet } from '../invoices/line-net.js';
import { computeDocumentAmounts } from '../invoices/document-amounts.js';
import {
  withShopSupplies,
  type ShopSuppliesSettings,
} from '../invoices/shop-supplies.helpers.js';
import { partFitmentNote } from './workshop-line-mark-fields.js';

/** One priced line as it appears on the estimate. Money fields are strings with two decimals. */
export type WorkshopEstimateLine = {
  source_line_id: string;
  /** AUT-3886: the task of the line; absent on the surcharge line and on older versions. */
  task_id?: string;
  type: WorkshopLineItemType;
  item_no: string;
  description: string;
  quantity: string;
  unit_price: string;
  /** Present when the line is priced gross (the invoice then shows this price, AUT-2528). */
  gross_unit_price?: string | null;
  /** AUT-4354: the line's own discount in percent; absent without one or for a EUR discount. */
  discount_percent?: string;
  /** AUT-3889: what the discount takes off the line, net and gross; absent without one. */
  discount_net?: string;
  discount_gross?: string;
  /** AUT-4352: the line is a fixed price; absent otherwise. */
  is_fixed_price?: boolean;
  /** AUT-4775: the line is given away; absent otherwise. */
  is_free_of_charge?: boolean;
  tax_rate: string;
  net: string;
  tax: string;
  gross: string;
};

export type EstimateSourceLine = {
  id: string;
  type: WorkshopLineItemType;
  item_no: string;
  description: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  gross_unit_price?: Prisma.Decimal | null;
  /** AUT-4354: required like `tax_rate`, so a select cannot silently drop the discount. */
  line_discount_type: DiscountType | null;
  line_discount_value: Prisma.Decimal | null;
  /** AUT-4368: null = the standard rate. Required, so that a select without it fails the type check. */
  tax_rate: Prisma.Decimal | null;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
  fitment_notes?: string | null;
  package_version_id: string | null;
  /** AUT-4352: the line is the operation's fixed price; 0 then means free of charge. */
  is_fixed_price?: boolean;
  /** AUT-4775: true = given away; false = the mark was removed. */
  free_of_charge?: boolean | null;
  /** AUT-4775: set once somebody checked that the part fits. */
  fitment_confirmed_at?: Date | null;
  /** AUT-640: null/omitted = the task's cost bearer. */
  cost_bearer?: CostBearer | null;
  customer_share_pct?: Prisma.Decimal | null;
};

export type EstimateCustomerSendBlockerCode =
  'ZERO_UNIT_PRICE' | 'CLAIMED_FITMENT';

export type EstimateCustomerSendBlocker = {
  code: EstimateCustomerSendBlockerCode;
  source_line_id: string;
  item_no: string;
  description: string;
};

export type EstimateSourceTask = {
  cost_bearer?: CostBearer | null;
  line_items: EstimateSourceLine[];
};

/**
 * AUT-640: the customer sees only what the customer pays: warranty and internal lines are left
 * out, goodwill lines are cut down to the customer share. Single-bearer orders pass unchanged.
 */
function customerShareOfTaskLines(
  task: EstimateSourceTask,
): EstimateSourceLine[] {
  return task.line_items.flatMap((line) => {
    const bearer = effectiveLineCostBearer(task, line);
    if (bearer === CostBearer.CUSTOMER) return [line];
    if (bearer !== CostBearer.GOODWILL) return [];
    const { customer } = splitGoodwillLine(line);
    return customer ? [customer] : [];
  });
}

/**
 * AUT-4352: a free operation is priced 0 on purpose, and so is a line marked free (AUT-4775). A removed mark
 * makes the price count as missing again, also on a fixed-price line.
 */
function isZeroOnPurpose(line: EstimateSourceLine): boolean {
  return (
    line.free_of_charge === true ||
    (line.free_of_charge !== false && !!line.is_fixed_price)
  );
}

/**
 * Labor and part lines of the order. Cancelled part lines are dropped, the same
 * rule the invoice draft uses, so an estimate and the later invoice price the
 * same work.
 */
export function collectEstimateSourceLines(
  tasks: EstimateSourceTask[],
): EstimateSourceLine[] {
  return tasks
    .flatMap(customerShareOfTaskLines)
    .filter(
      (line) =>
        line.part_execution_status !==
        WorkshopPartLineExecutionStatus.CANCELLED,
    );
}

const ZERO = new Prisma.Decimal(0);

export const ESTIMATE_SHOP_SUPPLIES_LINE_ID = 'shop-supplies';

/** The shop supplies surcharge as its own line, exactly as the invoice adds it. */
function withEstimateShopSupplies(
  sources: EstimateSourceLine[],
  shopSupplies: ShopSuppliesSettings | null,
): EstimateSourceLine[] {
  return withShopSupplies(sources, shopSupplies).map((line) =>
    'id' in line
      ? line
      : {
          id: ESTIMATE_SHOP_SUPPLIES_LINE_ID,
          type: WorkshopLineItemType.FEE,
          item_no: '',
          description: line.description,
          quantity: toMoney(line.quantity),
          unit_price: toMoney(line.unit_price ?? 0),
          line_discount_type: null,
          line_discount_value: null,
          revenue_group_name:
            'revenue_group_name' in line ? line.revenue_group_name : null,
          tax_rate: line.tax_rate == null ? null : toMoney(line.tax_rate),
          part_execution_status: null,
          package_version_id: null,
        },
  );
}

/** Everything an estimate is priced with besides the order lines, per legal entity. */
export type EstimatePricing = {
  shopSupplies: ShopSuppliesSettings | null;
  tax: LineTaxContext;
};

/** The gross price, line discount and fixed-price mark, each only when the line has one. */
function optionalLinePrices(line: EstimateSourceLine) {
  return {
    ...(line.gross_unit_price != null
      ? { gross_unit_price: moneyString(toMoney(line.gross_unit_price)) }
      : {}),
    ...(line.line_discount_type === DiscountType.PERCENTAGE &&
    line.line_discount_value &&
    Number(line.line_discount_value)
      ? { discount_percent: moneyString(line.line_discount_value) }
      : {}),
    ...lineMarks(line),
  };
}

function lineMarks(line: EstimateSourceLine) {
  return {
    ...(line.is_fixed_price ? { is_fixed_price: true } : {}),
    ...(line.free_of_charge ? { is_free_of_charge: true } : {}),
  };
}

/** AUT-3889: how much the line's discount took off, against the same line without it. */
function lineDiscountTaken(
  line: EstimateSourceLine,
  rate: Prisma.Decimal,
  net: Prisma.Decimal,
  gross: Prisma.Decimal,
) {
  if (!line.line_discount_type || !Number(line.line_discount_value ?? 0)) {
    return {};
  }
  const quantity = toMoney(line.quantity);
  const netBefore = quantity.mul(line.unit_price).toDecimalPlaces(2);
  const grossBefore =
    line.gross_unit_price != null
      ? quantity.mul(line.gross_unit_price).toDecimalPlaces(2)
      : netBefore.add(halfUpTax(netBefore, rate));
  return {
    discount_net: moneyString(netBefore.sub(net)),
    discount_gross: moneyString(grossBefore.sub(gross)),
  };
}

/** AUT-2528: same calculation as the invoice (`computeDocumentAmounts`); gross price wins. */
export function buildWorkshopEstimateLines(
  sources: EstimateSourceLine[],
  pricing: EstimatePricing,
): WorkshopEstimateLine[] {
  const all = withEstimateShopSupplies(sources, pricing.shopSupplies);
  const rates = new Map(
    all.map((line) => [line.id, resolveLineTaxRate(line, pricing.tax)]),
  );
  const amounts = computeDocumentAmounts(
    all.map((line) => ({
      id: line.id,
      quantity: toMoney(line.quantity),
      unitPrice: toMoney(line.unit_price),
      grossUnitPrice: line.gross_unit_price ?? null,
      taxRate: rates.get(line.id)!,
      lineDiscountType: line.line_discount_type,
      lineDiscountValue: line.line_discount_value,
    })),
  );
  return all.map((line) => {
    const quantity = toMoney(line.quantity);
    const lineAmounts = amounts.lines.get(line.id) ?? {
      net: ZERO,
      tax: ZERO,
      gross: ZERO,
    };
    return {
      source_line_id: line.id,
      type: line.type,
      item_no: line.item_no,
      description: line.description,
      quantity: quantityString(quantity),
      unit_price: moneyString(toMoney(line.unit_price)),
      ...optionalLinePrices(line),
      tax_rate: moneyString(rates.get(line.id)!),
      net: moneyString(lineAmounts.net),
      tax: moneyString(lineAmounts.tax),
      gross: moneyString(lineAmounts.gross),
      ...lineDiscountTaken(
        line,
        rates.get(line.id)!,
        lineAmounts.net,
        lineAmounts.gross,
      ),
    };
  });
}

/**
 * AUT-4354: the unit price a customer with hidden discounts sees: line net per unit, up to four decimals.
 */
export function netUnitPrice(line: WorkshopEstimateLine): string {
  const quantity = toMoney(line.quantity);
  return quantity.isZero()
    ? line.unit_price
    : toMoney(line.net)
        .div(quantity)
        .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP)
        .toString();
}

/** AUT-3889: whether the line carries a discount, in percent or in EUR. */
function isDiscountedLine(line: WorkshopEstimateLine): boolean {
  return Boolean(line.discount_percent || line.discount_net);
}

/** AUT-4354: the customer setting hides the discount of parts only. */
export function hidesLineDiscount(
  line: WorkshopEstimateLine,
  hidePartsDiscount: boolean | undefined,
): boolean {
  return Boolean(
    hidePartsDiscount &&
    line.type === WorkshopLineItemType.PART &&
    isDiscountedLine(line),
  );
}

/** What an approved baseline needs to be compared with the order now. */
export type EstimateBaseline = {
  lines: ReadonlyArray<{ source_line_id: string }>;
  totals: { document_amounts?: boolean };
};

/**
 * The order now, priced the way the approved baseline was priced, so an unchanged order compares equal (like with
 * like, ADR-0025: sent versions stay unchanged):
 * - A baseline from before AUT-2528 (no `document_amounts` marker) was priced as the sum of net + per-line VAT, no
 *   gross price, no shop supplies; its stored notice amounts use that sum too.
 * - A newer baseline uses the shared calculation; shop supplies are added only when the baseline has that line.
 */
export function buildCurrentEstimateForBaseline(
  sources: EstimateSourceLine[],
  baseline: EstimateBaseline,
  pricing: EstimatePricing,
): { lines: WorkshopEstimateLine[]; totalGross: string } {
  if (!baseline.totals.document_amounts) {
    const lines = sources.map((line) => ({
      ...line,
      gross_unit_price: null,
    }));
    const legacyLines = legacyEstimateLines(lines, pricing.tax);
    return {
      lines: legacyLines,
      totalGross: moneyString(
        legacyLines.reduce(
          (sum, line) => sum.add(line.gross),
          new Prisma.Decimal(0),
        ),
      ),
    };
  }
  const lines = buildWorkshopEstimateLines(sources, {
    tax: pricing.tax,
    shopSupplies: baseline.lines.some(
      (line) => line.source_line_id === ESTIMATE_SHOP_SUPPLIES_LINE_ID,
    )
      ? pricing.shopSupplies
      : null,
  });
  return {
    lines,
    totalGross: buildWorkshopEstimateTotals(lines).total_gross,
  };
}

/** The pre-AUT-2528 line calculation: net = quantity × unit price, VAT half-up per line. */
function legacyEstimateLines(
  sources: EstimateSourceLine[],
  taxContext: LineTaxContext,
): WorkshopEstimateLine[] {
  return sources.map((line) => {
    const quantity = toMoney(line.quantity);
    const unitPrice = toMoney(line.unit_price);
    const net = discountedLineNet(line);
    const rate = resolveLineTaxRate(line, taxContext);
    const tax = halfUpTax(net, rate);
    return {
      source_line_id: line.id,
      type: line.type,
      item_no: line.item_no,
      description: line.description,
      quantity: quantityString(quantity),
      unit_price: moneyString(unitPrice),
      ...lineMarks(line),
      tax_rate: moneyString(rate),
      net: moneyString(net),
      tax: moneyString(tax),
      gross: moneyString(net.add(tax)),
    };
  });
}

function isPackageTextLine(line: EstimateSourceLine): boolean {
  return (
    line.type === WorkshopLineItemType.FEE &&
    line.item_no === PACKAGE_TEXT_ITEM_NO &&
    Boolean(line.package_version_id)
  );
}

export function collectEstimateCustomerSendBlockers(
  sources: EstimateSourceLine[],
): EstimateCustomerSendBlocker[] {
  const blockers: EstimateCustomerSendBlocker[] = [];
  for (const line of sources) {
    if (
      toMoney(line.unit_price).isZero() &&
      !isZeroOnPurpose(line) &&
      !isPackageTextLine(line)
    ) {
      blockers.push({
        code: 'ZERO_UNIT_PRICE',
        source_line_id: line.id,
        item_no: line.item_no,
        description: line.description,
      });
      continue;
    }
    if (partFitmentNote(line) && !line.fitment_confirmed_at) {
      blockers.push({
        code: 'CLAIMED_FITMENT',
        source_line_id: line.id,
        item_no: line.item_no,
        description: line.description,
      });
    }
  }
  return blockers;
}

export function estimateLineDiscount(line: WorkshopEstimateLine) {
  if (line.discount_percent) {
    return {
      lineDiscountType: DiscountType.PERCENTAGE,
      lineDiscountValue: toMoney(line.discount_percent),
    };
  }
  return line.discount_net
    ? {
        lineDiscountType: DiscountType.FLAT_AMOUNT,
        lineDiscountValue: toMoney(line.discount_net),
      }
    : {};
}

export function buildWorkshopEstimateTotals(lines: WorkshopEstimateLine[]) {
  const amounts = computeDocumentAmounts(
    lines.map((line) => ({
      id: line.source_line_id,
      quantity: toMoney(line.quantity),
      unitPrice: toMoney(line.unit_price),
      grossUnitPrice:
        line.gross_unit_price != null ? toMoney(line.gross_unit_price) : null,
      taxRate: toMoney(line.tax_rate),
      ...estimateLineDiscount(line),
    })),
  );
  return {
    total_net: moneyString(amounts.totalNet),
    total_tax: moneyString(amounts.totalTax),
    total_gross: moneyString(amounts.totalGross),
    ...(amounts.roundingAmount.isZero()
      ? {}
      : { rounding_amount: moneyString(amounts.roundingAmount) }),
    tax_breakdown: amounts.taxBreakdown,
  };
}
