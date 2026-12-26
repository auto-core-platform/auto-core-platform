import { Prisma, VehicleSaleLineType } from '@prisma/client';
import {
  revenueGroupColumns,
  type DefaultRevenueGroups,
  type DefaultRevenueGroupSource,
} from '../../finance/default-revenue-groups.helpers.js';
import {
  computeStandardInvoiceTotals,
  convertGrossUnitPriceToNet,
  lineNetBeforeGlobalDiscount,
} from '../../invoices/invoice-snapshot-v2.js';
import { isDiscount, type SaleLine } from './vehicle-sale-line.rules.js';

/** Which default revenue group (export account) each line type takes. */
export const LINE_REVENUE_SOURCE: Record<
  Exclude<VehicleSaleLineType, 'DISCOUNT'>,
  DefaultRevenueGroupSource
> = {
  VEHICLE: 'vehicle_standard',
  ACCESSORY: 'accessory',
  FITTING: 'labor',
  TRANSFER: 'transfer',
  OTHER: 'manual',
};

function invoiceItem(
  line: SaleLine,
  discount: SaleLine | undefined,
  context: {
    vehicleDescription: string;
    taxRate: Prisma.Decimal;
    groups: DefaultRevenueGroups;
  },
) {
  const type = line.line_type as keyof typeof LINE_REVENUE_SOURCE;
  const unitPrice = convertGrossUnitPriceToNet(
    line.unit_price_gross,
    context.taxRate,
  );
  // The discount is agreed gross; the line carries it net, and the gross for the rounding.
  const discountNet = discount
    ? convertGrossUnitPriceToNet(discount.total_gross, context.taxRate)
    : null;
  const lineNet = lineNetBeforeGlobalDiscount({
    quantity: line.quantity,
    unitPrice,
    lineDiscountType: discountNet ? 'FLAT_AMOUNT' : null,
    lineDiscountValue: discountNet,
  }).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return {
    description:
      type === VehicleSaleLineType.VEHICLE
        ? context.vehicleDescription
        : line.description,
    quantity: line.quantity,
    unit_price: unitPrice,
    gross_unit_price: line.unit_price_gross,
    tax_rate: context.taxRate,
    line_total: lineNet,
    position: line.position,
    ...(discount
      ? {
          line_discount_type: 'FLAT_AMOUNT' as const,
          line_discount_value: discountNet,
          line_discount_gross: discount.total_gross,
        }
      : {}),
    ...revenueGroupColumns(context.groups[LINE_REVENUE_SOURCE[type]]),
  };
}

/**
 * Invoice items and totals of a standard-VAT sale with lines: every line is an item, a discount is the line
 * discount of its target (no negative line, so partial credits keep working). The totals come from the same
 * calculation as the snapshot, so the agreed gross price is the invoice total.
 */
export function buildSaleLineInvoice(input: {
  lines: readonly SaleLine[];
  vehicleDescription: string;
  taxRate: Prisma.Decimal;
  groups: DefaultRevenueGroups;
}) {
  const discounts = new Map(
    input.lines
      .filter(isDiscount)
      .map((line) => [line.discount_target_line_id, line]),
  );
  const items = input.lines
    .filter((line) => !isDiscount(line))
    .map((line, position) => ({
      ...invoiceItem(line, discounts.get(line.id), input),
      position,
    }));
  const totals = computeStandardInvoiceTotals(
    items.map((item, index) => ({
      id: String(index),
      quantity: item.quantity,
      unitPrice: item.unit_price,
      grossUnitPrice: item.gross_unit_price,
      taxRate: item.tax_rate,
      lineDiscountType: item.line_discount_type ?? null,
      lineDiscountValue: item.line_discount_value ?? null,
      lineDiscountGross: item.line_discount_gross ?? null,
    })),
  );
  return { items, totals };
}
