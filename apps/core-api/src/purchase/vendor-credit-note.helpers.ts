import { BadRequestException } from '@nestjs/common';
import { Prisma, PurchaseTaxCode } from '@prisma/client';
import type { PurchaseTaxPolicy } from './purchase-invoice.helpers.js';
import { settledAmount } from './purchase-invoice-payment.helpers.js';

import Decimal = Prisma.Decimal;

export const VENDOR_CREDIT_NOTE_ERROR_CODES = {
  NOT_FOUND: 'VENDOR_CREDIT_NOTE_NOT_FOUND',
  NUMBER_REQUIRED: 'VENDOR_CREDIT_NOTE_NUMBER_REQUIRED',
  DUPLICATE_NUMBER: 'VENDOR_CREDIT_NOTE_DUPLICATE_NUMBER',
  AMOUNT_INVALID: 'VENDOR_CREDIT_NOTE_AMOUNT_INVALID',
  DATE_INVALID: 'VENDOR_CREDIT_NOTE_DATE_INVALID',
  TAX_RATE_NOT_ALLOWED: 'VENDOR_CREDIT_NOTE_TAX_RATE_NOT_ALLOWED',
  BILL_INVALID: 'VENDOR_CREDIT_NOTE_BILL_INVALID',
  VENDOR_MISMATCH: 'VENDOR_CREDIT_NOTE_VENDOR_MISMATCH',
  EXCEEDS_CREDIT: 'VENDOR_CREDIT_NOTE_EXCEEDS_REMAINING',
} as const;

/** Largest amount the `Decimal(10, 2)` column takes. */
export const VENDOR_CREDIT_NOTE_MAX_AMOUNT = 99_999_999.99;

export function rejectCreditNote(
  code: string,
  message: string,
  params: Record<string, string> = {},
): never {
  throw new BadRequestException({ code, message, ...params });
}

/** Credit still open: total minus the active (not cancelled) offsets. */
export function remainingCredit(
  total: Prisma.Decimal.Value,
  offsets: Parameters<typeof settledAmount>[0],
): Decimal {
  return Decimal.max(new Decimal(total).minus(settledAmount(offsets)), 0);
}

/** Calendar day (YYYY-MM-DD) of the credit note; one day of slack for clients ahead of UTC. */
export function parseCreditDate(value: string, now: Date): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(value) &&
    date.getTime() <= now.getTime() + 86_400_000;
  if (!valid) {
    rejectCreditNote(
      VENDOR_CREDIT_NOTE_ERROR_CODES.DATE_INVALID,
      'The credit note date is invalid or in the future.',
    );
  }
  return date;
}

/** Domestic notes take a rate of the country; the other tax codes carry no VAT (as on bills). */
export function resolveCreditTaxRate(
  taxCode: PurchaseTaxCode,
  taxRate: number,
  policy: PurchaseTaxPolicy,
): number {
  if (taxCode !== PurchaseTaxCode.DOMESTIC) return 0;
  if (!policy.allowedRates.includes(taxRate)) {
    const rates = policy.allowedRates.join(', ');
    rejectCreditNote(
      VENDOR_CREDIT_NOTE_ERROR_CODES.TAX_RATE_NOT_ALLOWED,
      `The VAT rate must be one of ${rates} percent.`,
      { rates },
    );
  }
  return taxRate;
}

/** Net part of the gross amount, rounded to cents; the tax is the rest. */
export function netOfGross(
  gross: Prisma.Decimal,
  taxRate: Prisma.Decimal.Value,
): Prisma.Decimal {
  return gross
    .times(100)
    .div(new Decimal(taxRate).plus(100))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}
