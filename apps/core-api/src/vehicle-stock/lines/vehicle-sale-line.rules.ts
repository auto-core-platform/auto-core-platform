import { UnprocessableEntityException } from '@nestjs/common';
import {
  Prisma,
  VehicleSaleLineType,
  type VehicleSaleLine,
} from '@prisma/client';

export const VEHICLE_SALE_DISCOUNT_TOO_HIGH = 'VEHICLE_SALE_DISCOUNT_TOO_HIGH';
export const VEHICLE_SALE_DISCOUNT_EXISTS = 'VEHICLE_SALE_DISCOUNT_EXISTS';
export const VEHICLE_SALE_LINE_INVALID = 'VEHICLE_SALE_LINE_INVALID';
export const VEHICLE_SALE_TOTAL_INVALID = 'VEHICLE_SALE_TOTAL_INVALID';

/** Largest amount an invoice line can hold (`invoice_items` is Decimal(10,2)). */
export const MAX_LINE_AMOUNT = 99_999_999.99;

export type SaleLine = Pick<
  VehicleSaleLine,
  | 'id'
  | 'line_type'
  | 'position'
  | 'description'
  | 'quantity'
  | 'unit_price_gross'
  | 'total_gross'
  | 'discount_target_line_id'
>;

export const isDiscount = (line: Pick<SaleLine, 'line_type'>): boolean =>
  line.line_type === VehicleSaleLineType.DISCOUNT;

/** Every line except the car itself. A sale with none behaves like a sale with one price. */
export const extraLines = <T extends Pick<SaleLine, 'line_type'>>(
  lines: readonly T[],
): T[] =>
  lines.filter((line) => line.line_type !== VehicleSaleLineType.VEHICLE);

export function lineTotalGross(
  quantity: Prisma.Decimal,
  unitPriceGross: Prisma.Decimal,
): Prisma.Decimal {
  return quantity
    .mul(unitPriceGross)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** The agreed price of the sale: all lines, discounts counting as minus. */
export function salePriceOfLines(
  lines: readonly Pick<SaleLine, 'line_type' | 'total_gross'>[],
): Prisma.Decimal {
  return lines.reduce(
    (sum, line) =>
      isDiscount(line) ? sum.sub(line.total_gross) : sum.add(line.total_gross),
    new Prisma.Decimal(0),
  );
}

function refuse(code: string, message: string): never {
  throw new UnprocessableEntityException({ code, message });
}

/** One discount per target, never higher than it, and never on another discount. */
export function assertDiscountsFit(lines: readonly SaleLine[]): void {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const discounted = new Set<string>();
  for (const discount of lines.filter(isDiscount)) {
    const target = byId.get(discount.discount_target_line_id ?? '');
    if (!target || isDiscount(target)) {
      refuse(VEHICLE_SALE_LINE_INVALID, 'The discount has no position.');
    }
    if (discounted.has(target.id)) {
      refuse(VEHICLE_SALE_DISCOUNT_EXISTS, 'Position already has a discount.');
    }
    discounted.add(target.id);
    if (discount.total_gross.gt(target.total_gross)) {
      refuse(
        VEHICLE_SALE_DISCOUNT_TOO_HIGH,
        'The discount cannot be higher than its position.',
      );
    }
  }
}

export function assertLineAmount(total: Prisma.Decimal): void {
  if (total.lte(0) || total.gt(MAX_LINE_AMOUNT)) {
    refuse(VEHICLE_SALE_TOTAL_INVALID, 'The amount is out of range.');
  }
}
