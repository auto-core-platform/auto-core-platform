import { UnprocessableEntityException } from '@nestjs/common';
import {
  Prisma,
  VehicleSaleLineTaxRule,
  VehicleSaleLineType,
  type VehicleSaleLine,
} from '@prisma/client';

export const VEHICLE_SALE_DISCOUNT_TOO_HIGH = 'VEHICLE_SALE_DISCOUNT_TOO_HIGH';
export const VEHICLE_SALE_DISCOUNT_EXISTS = 'VEHICLE_SALE_DISCOUNT_EXISTS';
export const VEHICLE_SALE_LINE_INVALID = 'VEHICLE_SALE_LINE_INVALID';
export const VEHICLE_SALE_TOTAL_INVALID = 'VEHICLE_SALE_TOTAL_INVALID';
export const VEHICLE_SALE_DISCOUNT_ON_PASS_THROUGH =
  'VEHICLE_SALE_DISCOUNT_ON_PASS_THROUGH';
export const VEHICLE_SALE_PASS_THROUGH_UNCONFIRMED =
  'VEHICLE_SALE_PASS_THROUGH_UNCONFIRMED';
export const VEHICLE_SALE_DISCOUNT_ON_NOVA = 'VEHICLE_SALE_DISCOUNT_ON_NOVA';

/** AUT-4550: the line types that may be money paid in the customer's name. */
export const PASS_THROUGH_LINE_TYPES: readonly VehicleSaleLineType[] = [
  VehicleSaleLineType.REGISTRATION_FEE,
  VehicleSaleLineType.OTHER,
];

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
> & { tax_rule?: VehicleSaleLineTaxRule };

export const isDiscount = (line: Pick<SaleLine, 'line_type'>): boolean =>
  line.line_type === VehicleSaleLineType.DISCOUNT;

export const isPassThrough = (line: Pick<SaleLine, 'tax_rule'>): boolean =>
  line.tax_rule === VehicleSaleLineTaxRule.PASS_THROUGH;

/** In the total, but no revenue and in no VAT base: pass-through money and NoVA (AUT-4555). */
export const isNonRevenue = (line: Pick<SaleLine, 'tax_rule'>): boolean =>
  isPassThrough(line) || line.tax_rule === VehicleSaleLineTaxRule.NOVA;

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

/** What the customer pays: all lines, discounts counting as minus (`total_gross`). */
export function totalGrossOfLines(
  lines: readonly Pick<SaleLine, 'line_type' | 'total_gross'>[],
): Prisma.Decimal {
  return lines.reduce(
    (sum, line) =>
      isDiscount(line) ? sum.sub(line.total_gross) : sum.add(line.total_gross),
    new Prisma.Decimal(0),
  );
}

/** The taxed price of the sale (`sale_price`): without money paid in the customer's name and NoVA. */
export function salePriceOfLines(
  lines: readonly Pick<SaleLine, 'line_type' | 'total_gross' | 'tax_rule'>[],
): Prisma.Decimal {
  return totalGrossOfLines(lines.filter((line) => !isNonRevenue(line)));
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
    // The discount would lower the taxed price of the car instead.
    if (isPassThrough(target)) {
      refuse(
        VEHICLE_SALE_DISCOUNT_ON_PASS_THROUGH,
        'Money paid for the customer cannot have a discount.',
      );
    }
    if (target.tax_rule === VehicleSaleLineTaxRule.NOVA) {
      refuse(VEHICLE_SALE_DISCOUNT_ON_NOVA, 'NoVA cannot have a discount.');
    }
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

/** AUT-4550: what the buyer pays, money paid for them included; a sale without lines has no total. */
export function amountToPay(sale: {
  sale_price: Prisma.Decimal;
  total_gross: Prisma.Decimal | null;
}): Prisma.Decimal {
  return sale.total_gross ?? sale.sale_price;
}
