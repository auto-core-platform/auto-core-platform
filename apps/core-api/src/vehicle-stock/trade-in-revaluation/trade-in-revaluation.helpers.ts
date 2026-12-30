import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehiclePurchaseStatus,
  VehiclePurchaseTaxBasis,
  VehicleSaleStatus,
} from '@prisma/client';
import { creditAfterLoan, splitLoan } from '../loan/vehicle-loan.split.js';

export const TRADE_IN_REVALUATION_ERRORS = {
  CAR_SOLD: 'VEHICLE_TRADE_IN_CAR_SOLD',
  NOT_CHANGEABLE: 'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE',
  IN_MARGIN_VAT: 'VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT',
  NOT_LOWER: 'VEHICLE_TRADE_IN_VALUE_NOT_LOWER',
  STALE: 'VEHICLE_TRADE_IN_PROPOSAL_STALE',
  SIGNATURE_REQUIRED: 'VEHICLE_TRADE_IN_SIGNATURE_REQUIRED',
  FILE_UNSUPPORTED: 'VEHICLE_TRADE_IN_FILE_UNSUPPORTED',
} as const;

export type TradeInValueBlock =
  | typeof TRADE_IN_REVALUATION_ERRORS.CAR_SOLD
  | typeof TRADE_IN_REVALUATION_ERRORS.NOT_CHANGEABLE
  | typeof TRADE_IN_REVALUATION_ERRORS.IN_MARGIN_VAT;

const BLOCK_MESSAGES: Record<TradeInValueBlock, string> = {
  VEHICLE_TRADE_IN_CAR_SOLD:
    'The traded-in car is already sold. Book the difference by hand.',
  VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE:
    'The trade-in value of this sale can no longer be changed.',
  VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT:
    'The invoiced margin VAT depends on the trade-in value. Credit the invoice and take the sale back.',
};

export function blockedError(code: TradeInValueBlock): ConflictException {
  return new ConflictException({ code, message: BLOCK_MESSAGES[code] });
}

export function staleError(): ConflictException {
  return new ConflictException({
    code: TRADE_IN_REVALUATION_ERRORS.STALE,
    message: 'The trade-in changed meanwhile. Reload and try again.',
  });
}

export type ValueBlockFacts = {
  saleStatus: VehicleSaleStatus;
  /** An invoiced sale whose invoice was credited goes the take-back way instead. */
  invoiceCredited: boolean;
  purchaseStatus: VehiclePurchaseStatus | null;
  taxBasis: VehiclePurchaseTaxBasis | null;
  /** The received car was sold or has left stock. */
  carGone: boolean;
  /** AUT-4240: the trade-in has an actual value below the agreed amount. */
  hasActualValue: boolean;
};

/** Why the value cannot be changed, or null. */
export function findValueBlock(
  facts: ValueBlockFacts,
): TradeInValueBlock | null {
  if (facts.carGone) return TRADE_IN_REVALUATION_ERRORS.CAR_SOLD;
  const open =
    facts.saleStatus === VehicleSaleStatus.DRAFT ||
    (facts.saleStatus === VehicleSaleStatus.INVOICED && !facts.invoiceCredited);
  // A seller's invoice with VAT would need a correction of its own.
  const taxed =
    facts.taxBasis === VehiclePurchaseTaxBasis.VAT_SHOWN ||
    facts.taxBasis === VehiclePurchaseTaxBasis.EU_TAX_FREE;
  const usable =
    open &&
    !taxed &&
    facts.purchaseStatus !== null &&
    facts.purchaseStatus !== VehiclePurchaseStatus.CANCELLED;
  if (!usable) return TRADE_IN_REVALUATION_ERRORS.NOT_CHANGEABLE;
  // AUT-4240: the invoice froze "agreed minus actual" in its margin VAT, which nothing here corrects.
  return facts.saleStatus === VehicleSaleStatus.INVOICED && facts.hasActualValue
    ? TRADE_IN_REVALUATION_ERRORS.IN_MARGIN_VAT
    : null;
}

export function assertLowerValue(
  newValue: Prisma.Decimal,
  currentValue: Prisma.Decimal,
): void {
  if (newValue.gt(0) && newValue.lt(currentValue)) return;
  throw new UnprocessableEntityException({
    code: TRADE_IN_REVALUATION_ERRORS.NOT_LOWER,
    message: 'The new value must be above zero and below the current one.',
  });
}

/** Arrival mileage minus contract mileage; null while either is unknown. */
export function mileageDifference(
  agreed: number | null,
  arrival: number | null,
): number | null {
  return agreed === null || arrival === null ? null : arrival - agreed;
}

/**
 * An open loan is paid to the bank out of the trade-in value; the rest counts for the customer. A negative
 * rest is what the value no longer covers.
 */
export function loanSplit(
  purchase: {
    loan_open: boolean | null;
    loan_bank: string | null;
    loan_amount: Prisma.Decimal | null;
    /** AUT-4601: the recorded financing replaces what the seller declared. */
    loan?: { bank: string; amount: Prisma.Decimal | null } | null;
  },
  value: Prisma.Decimal,
) {
  const open =
    purchase.loan ?? (purchase.loan_open ? declared(purchase) : null);
  const split = splitLoan(value, { loan: open });
  if (!open || !split?.bankAmount) return null;
  return {
    bank: open.bank,
    loan_amount: split.bankAmount.toFixed(2),
    to_bank: value.sub(split.customerShare).toFixed(2),
    remainder: split.customerShare.sub(split.customerOwes).toFixed(2),
  };
}

/** AUT-4791: a recorded loan without an amount leaves the rest to pay unknown. */
export function loanAmountMissing(
  purchase: {
    purchase_price: Prisma.Decimal;
    loan: { amount: Prisma.Decimal | null } | null;
  } | null,
): boolean {
  if (!purchase) return false;
  const { purchase_price: value, loan } = purchase;
  return creditAfterLoan(value, splitLoan(value, { loan })) === null;
}

function declared(purchase: {
  loan_bank: string | null;
  loan_amount: Prisma.Decimal | null;
}) {
  return { bank: purchase.loan_bank, amount: purchase.loan_amount };
}
