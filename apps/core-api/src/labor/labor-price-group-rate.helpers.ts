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

interface RateChangeGroup {
  id: string;
  tenant_id: string;
  hourly_rate: Prisma.Decimal;
  created_at: Date;
  rates: PriceGroupRateRow[];
}

/**
 * Records "this group costs `rate` from `validFrom`": a baseline row for the old rate
 * (once, so the history starts at the group's creation), then the new row. A change
 * that equals the rate already valid on that day writes nothing, so saving a name or
 * the active flag never adds history. Returns true when the change applies today, so
 * the caller also updates the group's base rate column (read by older code paths).
 */
export async function recordRateFrom(
  tx: Prisma.TransactionClient,
  group: RateChangeGroup,
  rate: Prisma.Decimal,
  validFrom: string,
  today: string,
): Promise<boolean> {
  if (pickRateAt(group.hourly_rate, group.rates, validFrom).equals(rate)) {
    return false;
  }
  const baselineDate = toIsoDate(group.created_at);
  if (group.rates.length === 0 && baselineDate < validFrom) {
    await tx.laborPriceGroupRate.create({
      data: {
        tenant_id: group.tenant_id,
        labor_price_group_id: group.id,
        hourly_rate: group.hourly_rate,
        valid_from: new Date(`${baselineDate}T00:00:00.000Z`),
      },
    });
  }
  const validFromDate = new Date(`${validFrom}T00:00:00.000Z`);
  await tx.laborPriceGroupRate.upsert({
    where: {
      tenant_id_labor_price_group_id_valid_from: {
        tenant_id: group.tenant_id,
        labor_price_group_id: group.id,
        valid_from: validFromDate,
      },
    },
    create: {
      tenant_id: group.tenant_id,
      labor_price_group_id: group.id,
      hourly_rate: rate,
      valid_from: validFromDate,
    },
    update: { hourly_rate: rate },
  });
  return validFrom <= today;
}
