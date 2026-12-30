import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;

/** The open financing of a purchase: the recorded loan, or the one the seller declared in the contract. */
export type LoanFacts = {
  loan?: { amount: Decimal | null } | null;
  loan_open?: boolean | null;
  loan_amount?: Decimal | null;
};

export type LoanSplit = {
  /** Null while the bank has not named it. */
  bankAmount: Decimal | null;
  /** What the dealer still owes the seller after the bank; zero while the amount is unknown. */
  customerShare: Decimal;
  /** How much the loan exceeds the value of the car: the seller owes this to the dealer. */
  customerOwes: Decimal;
};

/**
 * AUT-4601: only the debt is split, between the bank and the seller. Purchase price and margin stay.
 * Null for a car without a loan.
 */
export function splitLoan(price: Decimal, facts: LoanFacts): LoanSplit | null {
  if (!facts.loan && !facts.loan_open) return null;
  const amount = (facts.loan ? facts.loan.amount : facts.loan_amount) ?? null;
  const zero = new Decimal(0);
  if (!amount) {
    return { bankAmount: null, customerShare: zero, customerOwes: zero };
  }
  return {
    bankAmount: amount,
    customerShare: Decimal.max(price.minus(amount), zero),
    customerOwes: Decimal.max(amount.minus(price), zero),
  };
}

/**
 * What a trade-in takes off the sale: its value without a loan, else the seller's part. Null while the
 * loan amount is unknown: then the rest to pay is not known either (AUT-4791).
 */
export function creditAfterLoan(
  value: Decimal,
  split: LoanSplit | null,
): Decimal | null {
  if (!split) return value;
  return split.bankAmount ? split.customerShare : null;
}

/** What the car is worth to the seller after the bank: the whole price without a loan. */
export function sellerShare(price: Decimal, facts: LoanFacts): Decimal {
  return splitLoan(price, facts)?.customerShare ?? price;
}

/**
 * What a trade-in of this value takes off the sale invoice after the recorded loan. An amount the bank
 * has not named leaves the value as it is, like the credit of an invoice already written.
 */
export function invoiceCredit(
  value: Decimal,
  loan: { amount: Decimal | null } | null,
): Decimal {
  return loan?.amount ? sellerShare(value, { loan }) : value;
}

/**
 * The part of a lower trade-in value the sale invoice does not take back, because it had never credited
 * it: the loan takes it. Zero without a loan.
 */
export function uncreditedDrop(
  oldValue: Decimal,
  newValue: Decimal,
  loan: { amount: Decimal | null } | null,
): Decimal {
  return oldValue
    .sub(newValue)
    .sub(invoiceCredit(oldValue, loan).sub(invoiceCredit(newValue, loan)));
}
