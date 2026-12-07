import { resolveLoanerFeeQuantityDays } from '../workshop/workshop-loaner-fee.helpers.js';

export type LoanerReturnCost = {
  dailyRateCents: number | null;
  plannedDays: number;
  actualDays: number;
  lateDays: number;
  suggestedCents: number;
};

/** Cost proposal for a return: actual days (handover to return) x daily rate; late days vs. the plan. */
export function computeLoanerReturnCost(params: {
  plannedFrom: Date;
  plannedTo: Date;
  handedOverAt: Date | null;
  returnedAt: Date;
  dailyRateCents: number | null;
}): LoanerReturnCost {
  const plannedDays = resolveLoanerFeeQuantityDays(
    params.plannedFrom.toISOString(),
    params.plannedTo.toISOString(),
  );
  const actualDays = resolveLoanerFeeQuantityDays(
    (params.handedOverAt ?? params.plannedFrom).toISOString(),
    params.returnedAt.toISOString(),
  );
  return {
    dailyRateCents: params.dailyRateCents,
    plannedDays,
    actualDays,
    lateDays: Math.max(0, actualDays - plannedDays),
    suggestedCents: actualDays * (params.dailyRateCents ?? 0),
  };
}

/** Days x rate when the amount is the untouched proposal; otherwise one line with the entered amount. */
export function resolveLoanerFeeLineAmount(
  cost: LoanerReturnCost,
  feeCents: number,
): { unitPriceCents: number; quantityDays: number } {
  if (
    cost.dailyRateCents != null &&
    feeCents === cost.actualDays * cost.dailyRateCents
  ) {
    return {
      unitPriceCents: cost.dailyRateCents,
      quantityDays: cost.actualDays,
    };
  }
  return { unitPriceCents: feeCents, quantityDays: 1 };
}
