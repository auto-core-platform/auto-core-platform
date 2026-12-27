import { Prisma, SupplierReturnStatus } from '@prisma/client';
import { addIsoDays } from '../../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';

import Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);

export interface LineAmounts {
  quantity: Decimal;
  approved_quantity: Decimal | null;
  unit_cost: Decimal | null;
  deduction_percent: Decimal;
  shipped_quantity: Decimal;
  restocked_quantity: Decimal;
  scrapped_quantity: Decimal;
  refused_quantity: Decimal;
  closed_reason: string | null;
  credits: { quantity: Decimal }[];
}

const sum = (values: Decimal[]): Decimal =>
  values.reduce((total, value) => total.add(value), ZERO);

const max0 = (value: Decimal): Decimal => Decimal.max(value, ZERO);

/** Still on our shelf: not shipped and neither taken back nor scrapped. */
export function heldQuantity(line: LineAmounts): Decimal {
  const resolvedHeld = line.restocked_quantity
    .add(line.scrapped_quantity)
    .sub(line.refused_quantity);
  return max0(line.quantity.sub(line.shipped_quantity).sub(resolvedHeld));
}

/** Shipped and still waiting for a credit note or a refusal; nothing once settled without one. */
export function openShippedQuantity(line: LineAmounts): Decimal {
  if (line.closed_reason !== null) return ZERO;
  return max0(
    line.shipped_quantity
      .sub(line.refused_quantity)
      .sub(sum(line.credits.map((credit) => credit.quantity))),
  );
}

/** Units still here keep a line open, also after its shipped part was closed. */
export function lineSettled(line: LineAmounts): boolean {
  return heldQuantity(line).isZero() && openShippedQuantity(line).isZero();
}

/** What leaves with the shipment: the approved part, or all of it when nothing was decided. */
export function shipQuantity(line: LineAmounts): Decimal {
  return Decimal.min(
    line.approved_quantity ?? line.quantity,
    heldQuantity(line),
  );
}

/** Net credit for some units of a line; null when the price is unknown. */
export function creditFor(
  line: Pick<LineAmounts, 'unit_cost' | 'deduction_percent'>,
  quantity: Decimal,
): Decimal | null {
  if (line.unit_cost === null) return null;
  return line.unit_cost
    .mul(quantity)
    .mul(new Decimal(100).sub(line.deduction_percent))
    .div(100)
    .toDecimalPlaces(2);
}

/** Net credit the supplier owes: before the shipment on what may leave, afterwards on what left and was not refused. */
export function expectedCredit(
  status: SupplierReturnStatus,
  line: LineAmounts,
): Decimal | null {
  const units =
    status === SupplierReturnStatus.OPEN
      ? shipQuantity(line)
      : line.shipped_quantity.sub(line.refused_quantity);
  return creditFor(line, units);
}

/** A return is done once every line is settled; a cancelled one stays cancelled. */
export function statusAfterChange(
  status: SupplierReturnStatus,
  lines: LineAmounts[],
): SupplierReturnStatus {
  if (status === SupplierReturnStatus.CANCELLED) return status;
  if (lines.every(lineSettled)) return SupplierReturnStatus.CLOSED;
  return status === SupplierReturnStatus.CLOSED
    ? SupplierReturnStatus.SENT
    : status;
}

export interface ReturnRuleRow {
  brand_id: number | null;
  return_days: number | null;
  deduction_percent: Decimal;
}

/** The rule of the brand, else the supplier's default. */
export function ruleFor(
  rules: ReturnRuleRow[],
  brandId: number | null | undefined,
): ReturnRuleRow | undefined {
  return (
    (brandId != null
      ? rules.find((rule) => rule.brand_id === brandId)
      : undefined) ?? rules.find((rule) => rule.brand_id === null)
  );
}

/** The first return window of the lines to close, each counted from the day its goods came in. */
export function returnDeadline(
  rules: ReturnRuleRow[],
  lines: { brandId: number | null; receivedDay: string | null }[],
): Date | null {
  const ends = lines.flatMap(({ brandId, receivedDay }) => {
    const days = ruleFor(rules, brandId)?.return_days;
    return days == null || receivedDay === null
      ? []
      : [addIsoDays(receivedDay, days)];
  });
  const first = ends.sort()[0];
  return first === undefined ? null : new Date(`${first}T00:00:00.000Z`);
}

/** Days before the deadline from which the hint shows. */
export const DEADLINE_WARNING_DAYS = 5;

export type DeadlineState = 'NONE' | 'OK' | 'SOON' | 'OVERDUE';

export function deadlineState(
  status: SupplierReturnStatus,
  deadline: Date | null,
  today: string,
): DeadlineState {
  if (status !== SupplierReturnStatus.OPEN || deadline === null) return 'NONE';
  const day = deadline.toISOString().slice(0, 10);
  if (day < today) return 'OVERDUE';
  return day <= addIsoDays(today, DEADLINE_WARNING_DAYS) ? 'SOON' : 'OK';
}
