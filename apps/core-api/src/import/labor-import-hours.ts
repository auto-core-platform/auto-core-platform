import { Prisma } from '@prisma/client';
import { loadTenantAwMinutes } from '../labor/labor-aw-hours.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ImportRowIssue } from './import.types.js';

/*
 * Labor import files carry `standard_aw` as decimal hours; ACP stores AW units
 * (AUT-4338).
 */

/** Below or above these hours a time is more likely a wrong unit than a job. */
const MIN_LIKELY_HOURS = 0.05;
const MAX_LIKELY_HOURS = 20;

/** Minutes per AW of a make brand: its concern's value, else the tenant default. */
export type AwMinutesForBrand = (makeBrandId: number | null) => number;

export function hoursToAw(hours: number, awMinutes: number): number {
  return new Prisma.Decimal(hours)
    .mul(60)
    .div(awMinutes)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    .toNumber();
}

export function unlikelyHoursWarnings(hours: number): ImportRowIssue[] {
  if (hours >= MIN_LIKELY_HOURS && hours <= MAX_LIKELY_HOURS) {
    return [];
  }
  return [
    {
      code: 'LABOR_TIME_UNLIKELY',
      message: `Time below ${MIN_LIKELY_HOURS} h or above ${MAX_LIKELY_HOURS} h; standard_aw is read as decimal hours`,
      field: 'standard_aw',
    },
  ];
}

export async function loadAwMinutesByBrand(
  prisma: PrismaService,
  tenantId: string,
): Promise<AwMinutesForBrand> {
  const [tenantDefault, assignments] = await Promise.all([
    loadTenantAwMinutes(prisma, tenantId),
    prisma.catalogOemConcernMake.findMany({
      where: { tenant_id: tenantId },
      select: { brand_id: true, concern: { select: { aw_minutes: true } } },
    }),
  ]);
  const byBrand = new Map(
    assignments.map((a) => [a.brand_id, a.concern.aw_minutes]),
  );
  return (makeBrandId) =>
    (makeBrandId === null ? undefined : byBrand.get(makeBrandId)) ??
    tenantDefault;
}
