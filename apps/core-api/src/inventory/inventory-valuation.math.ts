import { Prisma, TransactionType } from '@prisma/client';

import Decimal = Prisma.Decimal;

const ZERO = new Decimal(0);

export interface ValuationState {
  averageUnitCost: Decimal | null;
  valuedQuantity: Decimal;
}

export interface ValuationBookingInput {
  type: TransactionType;
  quantity: Decimal | number | string;
  costBasis?: Decimal | number | string | null;
  isReversal?: boolean;
  /** AUT-1050 Gegenbuchung of an unvalued correction; see applyRevaluationGegenbuchungStep. */
  revaluationGegenbuchung?: boolean;
  /** Counter-booking of a manual receipt; see applyReceiptReversalStep. */
  receiptReversal?: boolean;
}

export interface ValuationStepResult {
  state: ValuationState;
  stampedCostBasis: Decimal | null;
  isUnvaluedGap: boolean;
}

export function roundUnitCost(value: Decimal): Decimal {
  return value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

export function roundQuantity(value: Decimal): Decimal {
  return value.toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
}

export function computeExtendedValue(
  quantity: Decimal | number | string,
  unitCost: Decimal | number | string,
): Decimal {
  return new Decimal(quantity.toString())
    .mul(new Decimal(unitCost.toString()))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function isTransferTransactionType(type: TransactionType): boolean {
  return (
    type === TransactionType.TRANSFER_IN ||
    type === TransactionType.TRANSFER_OUT
  );
}

export function isOutboundCostStampedType(type: TransactionType): boolean {
  return (
    type === TransactionType.SALE_ISSUE ||
    type === TransactionType.WORKSHOP_CONSUMPTION
  );
}

function toOptionalDecimal(
  value: Decimal | number | string | null | undefined,
): Decimal | null {
  if (value === null || value === undefined) {
    return null;
  }
  return new Decimal(value.toString());
}

function computeOutboundAdjustmentAverage(
  current: ValuationState,
  quantity: Decimal,
  unitCost: Decimal | null,
  nextQty: Decimal,
  isReversal: boolean,
): Decimal | null {
  if (
    unitCost === null ||
    current.averageUnitCost === null ||
    nextQty.lte(0) ||
    (!isReversal && unitCost.eq(current.averageUnitCost))
  ) {
    return current.averageUnitCost;
  }
  const priorTotal = current.valuedQuantity.mul(current.averageUnitCost);
  const nextTotal = priorTotal.add(quantity.mul(unitCost));
  return nextTotal.lte(0) ? ZERO : roundUnitCost(nextTotal.div(nextQty));
}

/**
 * AUT-1050 Gegenbuchung of an unvalued correction (null cost, no export value).
 * - Outbound: unwinds an unvalued inbound, which never entered the pool, so nothing changes.
 * - Inbound: unwinds an unvalued outbound, which already took its quantity out of the pool at the
 *   current average, so the quantity goes back at that average. The new valued row then removes it once.
 * With no average the unvalued outbound removed nothing, so nothing goes back.
 */
function applyRevaluationGegenbuchungStep(
  current: ValuationState,
  quantity: Decimal,
  incomingCost: Decimal | null,
): ValuationStepResult {
  const putsBack = quantity.gt(0) && current.averageUnitCost !== null;
  const base = current.valuedQuantity.lt(0) ? ZERO : current.valuedQuantity;
  return {
    state: putsBack
      ? {
          averageUnitCost: current.averageUnitCost,
          valuedQuantity: roundQuantity(base.add(quantity)),
        }
      : current,
    stampedCostBasis: incomingCost,
    isUnvaluedGap: false,
  };
}

/**
 * Counter-booking of a manual receipt: takes the received quantity out at the receipt's own cost.
 * - A receipt without a cost never entered the pool, so nothing changes.
 * - An emptied pool forgets its average, so the reversed price is not reused as the automatic value.
 */
function applyReceiptReversalStep(
  current: ValuationState,
  quantity: Decimal,
  receiptCost: Decimal | null,
): ValuationStepResult {
  if (receiptCost === null) {
    return { state: current, stampedCostBasis: null, isUnvaluedGap: false };
  }
  const rawRemaining = current.valuedQuantity.add(quantity);
  const nextQty = rawRemaining.lte(0) ? ZERO : roundQuantity(rawRemaining);
  return {
    state: {
      averageUnitCost: nextQty.eq(0)
        ? null
        : computeOutboundAdjustmentAverage(
            current,
            quantity,
            roundUnitCost(receiptCost),
            nextQty,
            true,
          ),
      valuedQuantity: nextQty,
    },
    stampedCostBasis: receiptCost,
    isUnvaluedGap: false,
  };
}

function applyInboundValuationStep(
  current: ValuationState,
  quantity: Decimal,
  incomingCost: Decimal | null,
): ValuationStepResult {
  if (incomingCost === null) {
    return {
      state: current,
      stampedCostBasis: null,
      isUnvaluedGap: true,
    };
  }

  const unitCost = roundUnitCost(incomingCost);
  const isRestart =
    current.valuedQuantity.lte(0) || current.averageUnitCost === null;
  const newQty = isRestart
    ? roundQuantity(quantity)
    : roundQuantity(current.valuedQuantity.add(quantity));
  const newAvg = isRestart
    ? unitCost
    : roundUnitCost(
        current.valuedQuantity
          .mul(current.averageUnitCost!)
          .add(quantity.mul(unitCost))
          .div(newQty),
      );

  return {
    state: {
      averageUnitCost: newAvg,
      valuedQuantity: newQty,
    },
    stampedCostBasis: unitCost,
    isUnvaluedGap: false,
  };
}

/**
 * Pure moving-average (gleitender Durchschnitt) state transition for one ledger booking.
 * - Transfers never change the legal entity's average or valued quantity.
 * - Inbound bookings with a unit cost mix into the average (or restart if valued qty <= 0).
 * - Inbound bookings without a unit cost are reported as gaps and do not invent a cost.
 * - Negative PURCHASE_RECEIPT bookings with a unit cost remove their value at that cost, so the average follows.
 * - Outbound bookings reduce valued quantity at the current average (clamped at 0, freezing the average)
 *   and stamp SALE_ISSUE / WORKSHOP_CONSUMPTION rows with the current average.
 */
export function applyValuationStep(
  current: ValuationState,
  booking: ValuationBookingInput,
): ValuationStepResult {
  const incomingCost = toOptionalDecimal(booking.costBasis);
  if (isTransferTransactionType(booking.type)) {
    return {
      state: current,
      stampedCostBasis: incomingCost,
      isUnvaluedGap: false,
    };
  }

  const quantity = new Decimal(booking.quantity.toString());
  if (quantity.eq(0)) {
    return {
      state: current,
      stampedCostBasis: incomingCost,
      isUnvaluedGap: false,
    };
  }

  if (booking.revaluationGegenbuchung) {
    return applyRevaluationGegenbuchungStep(current, quantity, incomingCost);
  }

  if (booking.receiptReversal) {
    return applyReceiptReversalStep(current, quantity, incomingCost);
  }

  if (quantity.gt(0)) {
    return applyInboundValuationStep(current, quantity, incomingCost);
  }

  // Outbound (quantity < 0)
  const stampedCostBasis = isOutboundCostStampedType(booking.type)
    ? (current.averageUnitCost ?? incomingCost)
    : incomingCost;
  const rawRemaining = current.valuedQuantity.add(quantity);
  const nextQty = rawRemaining.lte(0) ? ZERO : roundQuantity(rawRemaining);
  const unitCost = incomingCost !== null ? roundUnitCost(incomingCost) : null;
  // A negative receipt (scanner receipt reversal) takes its units out at their own unit cost, like a reversal.
  const removesAtOwnCost = booking.type === TransactionType.PURCHASE_RECEIPT;
  const averageUnitCost =
    booking.type === TransactionType.ADJUSTMENT || removesAtOwnCost
      ? computeOutboundAdjustmentAverage(
          current,
          quantity,
          unitCost,
          nextQty,
          removesAtOwnCost || Boolean(booking.isReversal),
        )
      : current.averageUnitCost;

  return {
    state: {
      // Freeze the last average when valued quantity reaches or crosses zero.
      averageUnitCost,
      valuedQuantity: nextQty,
    },
    stampedCostBasis,
    isUnvaluedGap: current.averageUnitCost === null && incomingCost === null,
  };
}

/**
 * AUT-3275: a supplier bill changes the value of the pool without moving stock. With no average or no valued
 * quantity there is nothing to change.
 */
export function applyRevaluation(
  current: ValuationState,
  stockAmount: Decimal,
): ValuationState {
  const { averageUnitCost, valuedQuantity } = current;
  if (averageUnitCost === null || valuedQuantity.lte(0)) return current;
  const next = averageUnitCost.add(stockAmount.div(valuedQuantity));
  return {
    averageUnitCost: roundUnitCost(Decimal.max(next, 0)),
    valuedQuantity,
  };
}
