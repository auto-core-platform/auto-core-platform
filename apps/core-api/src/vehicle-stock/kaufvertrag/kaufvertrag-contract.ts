/** AUT-3587: what the contract states beyond parties, vehicle, price and warranty regime. */
import { Prisma } from '@prisma/client';

export type KaufvertragCountry = 'AT' | 'DE';

export type KaufvertragTradeIn = {
  make: string;
  model: string;
  vin: string | null;
  plate: string | null;
  mileage: number | null;
  value: string;
  loan_open: boolean | null;
  loan_bank: string | null;
  loan_amount: string | null;
  known_accidents: string | null;
  known_defects: string | null;
  /**
   * AUT-4601: how a recorded loan lowers the credit for the old car; null without one.
   * `bank_part` is null while the bank has not named its amount.
   */
  payoff: { bank_part: string | null; owed_extra: string | null } | null;
};

export type KaufvertragContract = {
  country: KaufvertragCountry;
  plate: string | null;
  previous_owner_count: number | null;
  handover_items: string | null;
  /** `YYYY-MM` of the latest §57a sticker. */
  pickerl_valid_until: string | null;
  handover_city: string | null;
  /** Null under the margin scheme, which never shows the tax. */
  vat: { rate: string; net: string; tax: string } | null;
  trade_in: KaufvertragTradeIn | null;
  deposit: { amount: string; paid_on: string | null } | null;
  /**
   * Price less the seller's part of the trade-in and the deposit, as the invoice leaves it open.
   * Null while the loan amount of the trade-in is unknown.
   */
  amount_due: string | null;
  payment_method: string | null;
  payment_terms: string | null;
  known_defects: string | null;
  shortening_reason: string | null;
  /** End of the statutory two years, also when the period is shortened. */
  statutory_ends_on: string | null;
  /** VGG §10 Abs. 2a, contracts from 01.10.2026: a repair extends the period once. */
  improvement_extends: boolean;
  warranty_excluded: boolean;
  oral_promises: string | null;
};

/** Gross price split at the seller's VAT rate. */
export function splitVat(
  gross: Prisma.Decimal,
  ratePercent: Prisma.Decimal,
): { rate: string; net: string; tax: string } {
  const net = gross
    .div(ratePercent.div(100).plus(1))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return {
    rate: ratePercent.toString(),
    net: net.toFixed(2),
    tax: gross.minus(net).toFixed(2),
  };
}

export function amountDue(
  price: Prisma.Decimal,
  deductions: (Prisma.Decimal | null | undefined)[],
): string {
  const rest = deductions.reduce<Prisma.Decimal>(
    (open, deduction) => (deduction ? open.minus(deduction) : open),
    price,
  );
  return Prisma.Decimal.max(rest, 0).toFixed(2);
}
