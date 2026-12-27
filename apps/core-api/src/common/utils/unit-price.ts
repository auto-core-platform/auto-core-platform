import { Prisma } from '@prisma/client';

/** AUT-3264: purchase unit prices are stored with 4 decimals; line and total amounts stay at cents. */
export const UNIT_PRICE_DECIMALS = 4;

/** True when the price can be stored as typed, without rounding. */
export function fitsUnitPrice(value: Prisma.Decimal.Value): boolean {
  return new Prisma.Decimal(value).decimalPlaces() <= UNIT_PRICE_DECIMALS;
}

/** A stored unit price as text: at least 2 decimals, up to 4 ("17.00", "0.034"). */
export function formatUnitPrice(value: Prisma.Decimal.Value): string {
  const price = new Prisma.Decimal(value);
  return price.toFixed(Math.max(2, price.decimalPlaces()));
}

/** Net amount of one line: quantity times unit price, rounded half-up to the cent. */
export function lineNetAmount(
  quantity: Prisma.Decimal.Value,
  unitPrice: Prisma.Decimal.Value,
): Prisma.Decimal {
  return new Prisma.Decimal(quantity)
    .mul(unitPrice)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** For number-typed import planners: the price at storage precision, without float noise. */
export function roundUnitPriceNumber(value: number): number {
  return new Prisma.Decimal(value)
    .toDecimalPlaces(UNIT_PRICE_DECIMALS, Prisma.Decimal.ROUND_HALF_UP)
    .toNumber();
}
