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

/** What the car is worth to the seller after the bank: the whole price without a loan. */
export function sellerShare(price: Decimal, facts: LoanFacts): Decimal {
  return splitLoan(price, facts)?.customerShare ?? price;
}
