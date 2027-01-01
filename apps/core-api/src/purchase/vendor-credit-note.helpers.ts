import { BadRequestException } from '@nestjs/common';
import { Prisma, PurchaseTaxCode } from '@prisma/client';
import type { PurchaseTaxPolicy } from './purchase-invoice.helpers.js';
import {
  PURCHASE_PAYMENT_ERROR_CODES,
  settledAmount,
} from './purchase-invoice-payment.helpers.js';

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
  LEGAL_ENTITY_MISMATCH: 'VENDOR_CREDIT_NOTE_LEGAL_ENTITY_MISMATCH',
  EXPORTED: 'VENDOR_CREDIT_NOTE_EXPORTED',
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

type OffsetCredit = {
  vendor_id: string;
  legal_entity_id: string | null;
  remaining_amount: Prisma.Decimal;
};

type OffsetBill = {
  vendor_id: string;
  legal_entity_id: string | null;
  status: string;
  reverses_invoice_id?: string | null;
  /** Active counter-entries only. */
  reversals?: readonly unknown[];
};

/** Each company keeps its own books: its credit cannot settle another company's bill. */
function assertSameParties(credit: OffsetCredit, bill: OffsetBill): void {
  if (bill.vendor_id !== credit.vendor_id) {
    rejectCreditNote(
      VENDOR_CREDIT_NOTE_ERROR_CODES.VENDOR_MISMATCH,
      'The credit note and the bill belong to different suppliers.',
    );
  }
  if (
    credit.legal_entity_id &&
    bill.legal_entity_id &&
    credit.legal_entity_id !== bill.legal_entity_id
  ) {
    rejectCreditNote(
      VENDOR_CREDIT_NOTE_ERROR_CODES.LEGAL_ENTITY_MISMATCH,
      'The credit note and the bill belong to different companies.',
    );
  }
}

/** Whether `amount` of the credit may settle the bill, which still has `open` to pay. */
export function assertOffsetAllowed(
  credit: OffsetCredit,
  bill: OffsetBill,
  amount: Prisma.Decimal,
  open: Prisma.Decimal,
): void {
  assertSameParties(credit, bill);
  // AUT-2878: a reversed bill and its counter-entry are settled.
  const reversed =
    Boolean(bill.reverses_invoice_id) || (bill.reversals?.length ?? 0) > 0;
  if (bill.status !== 'POSTED' || reversed) {
    rejectCreditNote(
      PURCHASE_PAYMENT_ERROR_CODES.NOT_PAYABLE,
      'Payments can only be recorded on posted, unpaid bills.',
    );
  }
  if (amount.gt(open)) {
    rejectCreditNote(
      PURCHASE_PAYMENT_ERROR_CODES.EXCEEDS_OPEN,
      'The payment exceeds the open amount of the bill.',
    );
  }
  if (amount.gt(credit.remaining_amount)) {
    rejectCreditNote(
      VENDOR_CREDIT_NOTE_ERROR_CODES.EXCEEDS_CREDIT,
      'The amount exceeds the remaining credit.',
    );
  }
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
