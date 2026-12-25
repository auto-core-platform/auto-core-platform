import { CostBearer, Prisma, StandardFeeChargeBasis } from '@prisma/client';
import type { StandardFeeTrigger } from './standard-fee.types.js';

export type PlanLine = {
  id: string;
  taskId: string;
  type: 'LABOR' | 'PART' | 'FEE';
  quantity: Prisma.Decimal;
  catalogItemId: string | null;
  partRevenueGroupId: number | null;
  laborOperationId: string | null;
  laborCategoryId: string | null;
  /** Who pays the line: its own bearer, else the task's. */
  bearer: CostBearer;
  taskBearer: CostBearer;
  cancelled: boolean;
  standardFeeId: string | null;
  standardFeeAuto: boolean;
};

export type PlanFee = {
  id: string;
  chargeBasis: StandardFeeChargeBasis;
  triggers: StandardFeeTrigger[];
  /** Active, and not switched off at the site of the order. */
  available: boolean;
};

export type StandardFeePlanResult = {
  add: Array<{
    feeId: string;
    taskId: string;
    quantity: Prisma.Decimal;
    costBearer: CostBearer | null;
  }>;
  resize: Array<{ lineId: string; taskId: string; quantity: Prisma.Decimal }>;
  remove: Array<{ lineId: string; taskId: string }>;
};

/** Warranty and internal work carries no fee. */
const NO_FEE_BEARERS: ReadonlySet<CostBearer> = new Set([
  CostBearer.WARRANTY,
  CostBearer.INTERNAL,
]);

function matches(trigger: StandardFeeTrigger, line: PlanLine): boolean {
  switch (trigger.kind) {
    case 'LABOR_OPERATION':
      return line.laborOperationId === trigger.refId;
    case 'LABOR_CATEGORY':
      return line.laborCategoryId === trigger.refId;
    case 'PART':
      return line.type === 'PART' && line.catalogItemId === trigger.refId;
    case 'PART_REVENUE_GROUP':
      return (
        line.type === 'PART' &&
        String(line.partRevenueGroupId) === trigger.refId
      );
  }
}

export function triggerLines(fee: PlanFee, lines: PlanLine[]): PlanLine[] {
  return lines.filter(
    (line) =>
      !line.cancelled &&
      line.type !== 'FEE' &&
      !NO_FEE_BEARERS.has(line.bearer) &&
      fee.triggers.some((trigger) => matches(trigger, line)),
  );
}

/** Once per order, else the summed quantity of the triggering parts (1 for labor alone). */
export function feeQuantity(
  chargeBasis: StandardFeeChargeBasis,
  triggering: PlanLine[],
): Prisma.Decimal {
  const one = new Prisma.Decimal(1);
  if (chargeBasis === StandardFeeChargeBasis.PER_ORDER) return one;
  const parts = triggering
    .filter((line) => line.type === 'PART')
    .reduce((sum, line) => sum.add(line.quantity), new Prisma.Decimal(0));
  return parts.gt(0) ? parts : one;
}

/**
 * Which fee lines to add, resize and remove so the order matches its triggers. Only lines ACP added and nobody
 * touched (`standardFeeAuto`) change; a fee already on the order or removed from it is never added.
 */
export function planStandardFees(input: {
  fees: PlanFee[];
  lines: PlanLine[];
  dismissedFeeIds: ReadonlySet<string>;
  /** Lines on an issued invoice, which stay as billed. */
  billedLineIds: ReadonlySet<string>;
}): StandardFeePlanResult {
  const plan: StandardFeePlanResult = { add: [], resize: [], remove: [] };
  for (const fee of input.fees) {
    const triggering = triggerLines(fee, input.lines);
    const onOrder = input.lines.filter(
      (line) => line.standardFeeId === fee.id && !line.cancelled,
    );
    const changeable = onOrder.filter(
      (line) => line.standardFeeAuto && !input.billedLineIds.has(line.id),
    );
    if (triggering.length === 0) {
      plan.remove.push(
        ...changeable.map((line) => ({ lineId: line.id, taskId: line.taskId })),
      );
      continue;
    }
    const quantity = feeQuantity(fee.chargeBasis, triggering);
    if (onOrder.length === 0) {
      if (!fee.available || input.dismissedFeeIds.has(fee.id)) continue;
      const [first] = triggering;
      plan.add.push({
        feeId: fee.id,
        taskId: first.taskId,
        quantity,
        costBearer: NO_FEE_BEARERS.has(first.taskBearer)
          ? CostBearer.CUSTOMER
          : null,
      });
      continue;
    }
    plan.resize.push(
      ...changeable
        .filter((line) => !line.quantity.eq(quantity))
        .map((line) => ({ lineId: line.id, taskId: line.taskId, quantity })),
    );
  }
  return plan;
}
