import { Prisma } from '@prisma/client';

export interface PriceGroupRateRow {
  id: string;
  hourly_rate: Prisma.Decimal;
  valid_from: Date;
}

/** "YYYY-MM-DD" of the given instant (UTC, like the stored DATE values). */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Rate valid on `date`: the latest rate starting on or before it, else the group's base rate. */
export function pickRateAt(
  baseRate: Prisma.Decimal,
  rates: PriceGroupRateRow[],
  date: string,
): Prisma.Decimal {
  const valid = rates
    .filter((rate) => toIsoDate(rate.valid_from) <= date)
    .sort((a, b) => b.valid_from.getTime() - a.valid_from.getTime());
  return valid[0]?.hourly_rate ?? baseRate;
}

/** Prisma filter and order for "the rate valid on `date`" (newest first, one row). */
export function validRateSelect(date: string) {
  return {
    where: { valid_from: { lte: new Date(`${date}T00:00:00.000Z`) } },
    orderBy: { valid_from: 'desc' as const },
    take: 1,
    select: { hourly_rate: true },
  };
}
