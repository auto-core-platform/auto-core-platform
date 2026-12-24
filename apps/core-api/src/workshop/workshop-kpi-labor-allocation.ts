import { Prisma } from '@prisma/client';

/**
 * Who gets the invoiced hours and revenue of an order (AUT-3942): each task's labor
 * hours go to the mechanics who clocked on it, in proportion to their clocked time.
 * Without clocked time they go to the assigned mechanic.
 */

export type ClockedTaskEntry = {
  employee_id: string;
  started_at: Date;
  ended_at: Date | null;
};

function clockedMillisByMechanic(
  entries: readonly ClockedTaskEntry[],
  isMechanic: (employeeId: string) => boolean,
): Map<string, number> {
  const millis = new Map<string, number>();
  for (const entry of entries) {
    if (!entry.ended_at || !isMechanic(entry.employee_id)) continue;
    const duration = entry.ended_at.getTime() - entry.started_at.getTime();
    if (duration <= 0) continue;
    millis.set(
      entry.employee_id,
      (millis.get(entry.employee_id) ?? 0) + duration,
    );
  }
  return millis;
}

/** Labor hours of one task per mechanic; empty when nobody clocked and nobody is assigned. */
export function splitTaskHours(
  taskHours: Prisma.Decimal,
  entries: readonly ClockedTaskEntry[],
  assignedMechanicId: string | null,
  isMechanic: (employeeId: string) => boolean,
): Array<[string, Prisma.Decimal]> {
  const millis = clockedMillisByMechanic(entries, isMechanic);
  if (millis.size === 0) {
    return assignedMechanicId && isMechanic(assignedMechanicId)
      ? [[assignedMechanicId, taskHours]]
      : [];
  }
  const total = [...millis.values()].reduce((sum, value) => sum + value, 0);
  return [...millis].map(([employeeId, value]) => [
    employeeId,
    taskHours.mul(value).dividedBy(total),
  ]);
}

/**
 * Weights of an order's invoice amounts per mechanic: the labor-hour shares. Without labor
 * hours the clocked time counts, and only when nobody clocked do the assigned mechanics share
 * evenly; no hours are sold then.
 */
export function orderWeights(
  laborHours: ReadonlyMap<string, Prisma.Decimal>,
  entries: readonly ClockedTaskEntry[],
  isMechanic: (employeeId: string) => boolean,
): { weights: Array<[string, Prisma.Decimal]>; hasHours: boolean } {
  const hasHours = [...laborHours.values()].some((hours) => !hours.isZero());
  if (hasHours) return { weights: [...laborHours], hasHours };
  const millis = clockedMillisByMechanic(entries, isMechanic);
  const weights: Array<[string, Prisma.Decimal]> =
    millis.size > 0
      ? [...millis].map(([id, value]) => [id, new Prisma.Decimal(value)])
      : [...laborHours.keys()].map((id) => [id, new Prisma.Decimal(1)]);
  return { weights, hasHours };
}

const CENT = new Prisma.Decimal('0.01');

/**
 * Splits an amount by weights into two-decimal shares that add up to the amount exactly
 * (largest remainder). Symmetric for negative amounts, so a full credit nets every share to zero.
 */
export function splitByWeights(
  amount: Prisma.Decimal,
  weights: readonly Prisma.Decimal[],
): Prisma.Decimal[] {
  if (weights.length === 0) return [];
  const totalWeight = weights.reduce(
    (sum, weight) => sum.plus(weight),
    new Prisma.Decimal(0),
  );
  const exact = weights.map((weight) =>
    amount.mul(weight).dividedBy(totalWeight),
  );
  const shares = exact.map((share) =>
    share.toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN),
  );
  const ranked = exact
    .map((share, index) => ({
      index,
      remainder: share.minus(shares[index]).abs(),
    }))
    .sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  let rest = shares.reduce((left, share) => left.minus(share), amount);
  const step = amount.isNegative() ? CENT.neg() : CENT;
  for (const { index } of ranked) {
    if (rest.abs().lessThan(CENT)) break;
    shares[index] = shares[index].plus(step);
    rest = rest.minus(step);
  }
  // Sub-cent rest of an unrounded amount (scaled discount) stays with one share.
  shares[ranked[0].index] = shares[ranked[0].index].plus(rest);
  return shares;
}
