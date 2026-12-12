import { Prisma } from '@prisma/client';
import { marginVatGross } from './vehicle-cost.js';

export type VehicleStockAgeBucket =
  '0_30' | '31_60' | '61_90' | '91_180' | 'over_180';

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export function daysInStock(
  stockInDate: Date | null,
  asOf: Date,
): number | null {
  if (!stockInDate) return null;
  const stockInDay = Date.UTC(
    stockInDate.getUTCFullYear(),
    stockInDate.getUTCMonth(),
    stockInDate.getUTCDate(),
  );
  const asOfDay = Date.UTC(
    asOf.getUTCFullYear(),
    asOf.getUTCMonth(),
    asOf.getUTCDate(),
  );
  return Math.max(0, Math.floor((asOfDay - stockInDay) / MILLISECONDS_PER_DAY));
}

/** Mean days in stock over vehicles with a known stock-in date; null if none. */
export function averageDaysInStock(
  stockInDates: readonly (Date | null)[],
  asOf: Date,
): number | null {
  const days = stockInDates
    .map((date) => daysInStock(date, asOf))
    .filter((value): value is number => value !== null);
  if (days.length === 0) return null;
  return (
    Math.round((days.reduce((sum, d) => sum + d, 0) / days.length) * 10) / 10
  );
}

export function stockAgeBucket(
  days: number | null,
): VehicleStockAgeBucket | null {
  if (days === null) return null;
  if (days <= 30) return '0_30';
  if (days <= 60) return '31_60';
  if (days <= 90) return '61_90';
  if (days <= 180) return '91_180';
  return 'over_180';
}

export function calculateGrossMargin(
  salePrice: Prisma.Decimal,
  costBasisSnapshot: Prisma.Decimal,
): Prisma.Decimal {
  return salePrice.sub(costBasisSnapshot);
}

/** Margin as a percentage of the net sale price (trade margin), not of the cost basis (mark-up). */
export function calculateMarginPercent(
  grossMargin: Prisma.Decimal,
  salePrice: Prisma.Decimal,
): Prisma.Decimal {
  if (salePrice.isZero()) return new Prisma.Decimal(0);
  return grossMargin.mul(100).div(salePrice);
}

export type AskingPriceSource = 'LISTING' | 'SALE_DRAFT';

/** Listing price wins over the draft sale price; both are gross amounts. */
export function pickAskingPrice(
  listingGross: Prisma.Decimal | null | undefined,
  draftGross: Prisma.Decimal | null | undefined,
): { price: Prisma.Decimal; source: AskingPriceSource } | null {
  if (listingGross) return { price: listingGross, source: 'LISTING' };
  if (draftGross) return { price: draftGross, source: 'SALE_DRAFT' };
  return null;
}

/**
 * Calculated gross profit at the asking price: net price minus cost basis. Under margin
 * taxation the VAT only applies to the margin (gross - cost - margin VAT).
 */
export function calculateAskingProfit(
  askingGross: Prisma.Decimal,
  costBasis: Prisma.Decimal,
  marginTaxed: boolean,
  vatRatePercent: Prisma.Decimal,
): Prisma.Decimal {
  if (marginTaxed) {
    return askingGross
      .sub(costBasis)
      .sub(marginVatGross(askingGross, costBasis, vatRatePercent));
  }
  const net = askingGross
    .div(vatRatePercent.add(100).div(100))
    .toDecimalPlaces(2);
  return net.sub(costBasis);
}
