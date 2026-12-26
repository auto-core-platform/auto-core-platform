import { BadRequestException } from '@nestjs/common';
import { omitDocumentStorage } from './purchase-invoice-document.helpers.js';
import { isISO8601 } from 'class-validator';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import type { RecordPurchaseInvoicePaymentDto } from './dto/purchase-invoice-payment.dto.js';
import {
  BILLED_LINES_SELECT,
  missingQuantity,
} from './purchase-billed-goods.helpers.js';
import { siteDay } from '../common/i18n/vienna-date-time.js';

import Decimal = Prisma.Decimal;

export const PURCHASE_PAYMENT_ERROR_CODES = {
  NOT_PAYABLE: 'PURCHASE_PAYMENT_INVOICE_NOT_PAYABLE',
  AMOUNT_INVALID: 'PURCHASE_PAYMENT_AMOUNT_INVALID',
  EXCEEDS_OPEN: 'PURCHASE_PAYMENT_EXCEEDS_OPEN_AMOUNT',
  NOT_FOUND: 'PURCHASE_PAYMENT_NOT_FOUND',
  ALREADY_CANCELLED: 'PURCHASE_PAYMENT_ALREADY_CANCELLED',
  COLLECTIVE_DEBIT: 'PURCHASE_PAYMENT_PART_OF_COLLECTIVE_DEBIT',
  DATE_INVALID: 'PURCHASE_PAYMENT_DATE_INVALID',
  CANCEL_DATE_INVALID: 'PURCHASE_PAYMENT_CANCEL_DATE_INVALID',
  CANCEL_REASON_REQUIRED: 'PURCHASE_PAYMENT_CANCEL_REASON_REQUIRED',
  SKONTO_NOT_ALLOWED: 'PURCHASE_PAYMENT_SKONTO_NOT_ALLOWED',
  SKONTO_NOTE_REQUIRED: 'PURCHASE_PAYMENT_SKONTO_NOTE_REQUIRED',
} as const;

/**
 * AUT-2878: a bill with an active counter-entry, and the counter-entry itself, are settled: they never count as
 * payable, open or overdue and take no payment.
 */
export const NOT_REVERSED_WHERE: Prisma.PurchaseInvoiceWhereInput = {
  reverses_invoice_id: null,
  reversals: { none: { status: { not: PurchaseInvoiceStatus.CANCELLED } } },
};

/** Include of the active counter-entries, so a list row can show a reversed bill as settled. */
export const ACTIVE_REVERSALS_INCLUDE = {
  where: { status: { not: PurchaseInvoiceStatus.CANCELLED } },
  select: { id: true },
} as const;

type PaymentAmounts = {
  amount: Prisma.Decimal.Value;
  discount_amount: Prisma.Decimal.Value;
  cancelled_at?: Date | null;
};

/** Amount settled by the active (not cancelled) payments: money plus Skonto. */
export function settledAmount(payments: readonly PaymentAmounts[]): Decimal {
  return payments
    .filter((p) => !p.cancelled_at)
    .reduce(
      (sum, p) => sum.plus(p.amount).plus(p.discount_amount),
      new Decimal(0),
    );
}

export function openAmount(
  total: Prisma.Decimal.Value,
  payments: readonly PaymentAmounts[],
): Decimal {
  return Decimal.max(new Decimal(total).minus(settledAmount(payments)), 0);
}

/**
 * `paid_amount` / `open_amount` as 2-decimal strings for the response. A PAID bill without payment rows
 * (paid before payments existed) counts as fully paid.
 */
export function withPaymentSummary<
  T extends {
    total_amount: Prisma.Decimal.Value;
    status?: string;
    reverses_invoice_id?: string | null;
    /** Active (not cancelled) counter-entries only. */
    reversals?: readonly unknown[];
  },
>(
  invoice: T,
  payments: readonly PaymentAmounts[],
): T & { paid_amount: string; open_amount: string } {
  const legacyPaid = invoice.status === 'PAID' && settledAmount(payments).eq(0);
  const reversed =
    Boolean(invoice.reverses_invoice_id) ||
    (invoice.reversals?.length ?? 0) > 0;
  return {
    ...invoice,
    paid_amount: legacyPaid
      ? new Decimal(invoice.total_amount).toFixed(2)
      : settledAmount(payments).toFixed(2),
    open_amount:
      legacyPaid || reversed
        ? '0.00'
        : openAmount(invoice.total_amount, payments).toFixed(2),
  };
}

/** Relation a list query loads so each row can carry its net and VAT. */
export const PURCHASE_INVOICE_LIST_LINES = {
  select: {
    quantity: true,
    unit_price: true,
    shortage_quantity: true,
    released_quantity: true,
    purchase_order_item: {
      select: {
        quantity_received: true,
        purchase_invoice_lines: BILLED_LINES_SELECT,
      },
    },
  },
} as const;

type LineNetInput = {
  quantity: Prisma.Decimal.Value;
  unit_price: Prisma.Decimal.Value;
};

/** Net = sum of the per line rounded quantity x price (as stored into `line_total`); VAT is the rest of the total. */
export function netAndTaxAmounts(
  total: Prisma.Decimal.Value,
  lines: readonly LineNetInput[],
): { net_amount: string; tax_amount: string } {
  const net = lines.reduce(
    (sum, line) =>
      sum.plus(
        new Decimal(line.quantity)
          .mul(line.unit_price)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
      ),
    new Decimal(0),
  );
  return {
    net_amount: net.toFixed(2),
    tax_amount: new Decimal(total).minus(net).toFixed(2),
  };
}

/**
 * Skonto still to be had on a posted bill (AUT-2766): total x percent while the deadline runs (today in
 * Europe/Vienna included). Null otherwise, and after any payment: a part payment leaves no Skonto.
 */
function skontoAtStake(
  invoice: {
    total_amount: Prisma.Decimal.Value;
    status?: string;
    skonto_percent?: Prisma.Decimal.Value | null;
    skonto_deadline?: Date | null;
  },
  payments: readonly PaymentAmounts[],
  now: Date = new Date(),
): string | null {
  const {
    status,
    skonto_percent: percent,
    skonto_deadline: deadline,
  } = invoice;
  if (status !== 'POSTED' || percent == null || !deadline) return null;
  if (deadline.toISOString().slice(0, 10) < viennaIsoDay(now)) return null;
  if (payments.some((payment) => !payment.cancelled_at)) return null;
  const amount = new Decimal(invoice.total_amount)
    .times(percent)
    .div(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return amount.gt(0) ? amount.toFixed(2) : null;
}

/** List row: summary fields instead of the payment and line rows. */
export function toListRowWithPaymentSummary<
  T extends {
    total_amount: Prisma.Decimal.Value;
    status?: string;
    skonto_percent?: Prisma.Decimal.Value | null;
    skonto_deadline?: Date | null;
    payments: readonly PaymentAmounts[];
    lines: ReadonlyArray<LineNetInput & Parameters<typeof missingQuantity>[0]>;
    reverses_invoice_id?: string | null;
    reversals?: readonly unknown[];
  },
>(row: T) {
  const { payments, lines, ...rest } = row;
  const settledByReversal =
    Boolean(row.reverses_invoice_id) || (row.reversals?.length ?? 0) > 0;
  return {
    // AUT-4594: the payment list marks a bill whose goods are still missing.
    has_missing_goods:
      !settledByReversal &&
      row.status !== 'CANCELLED' &&
      lines.some((line) => missingQuantity(line).gt(0)),
    ...withPaymentSummary(omitDocumentStorage(rest), payments),
    ...netAndTaxAmounts(rest.total_amount, lines),
    skonto_amount: skontoAtStake(row, payments),
  };
}

/** Calendar day as a Date for a `@db.Date` column; no value means today in the site time zone. */
export function toPaymentDate(value: string | undefined, now: Date): Date {
  const day = value ? value.slice(0, 10) : siteDay(now);
  return new Date(`${day}T00:00:00.000Z`);
}

/** Trimmed cancel reason; blank values are rejected so no empty reason is stored. */
export function requireCancelReason(reason: string | undefined): string {
  const trimmed = (reason ?? '').trim();
  if (!trimmed) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.CANCEL_REASON_REQUIRED,
      'A cancel reason is required.',
    );
  }
  return trimmed;
}

/** Strict ISO-8601 value that starts with a full calendar day (YYYY-MM-DD, optionally with time). */
function isFullIsoDay(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}(T|$)/.test(value) && isISO8601(value, { strict: true })
  );
}

function reject(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

type InvoicePaymentTerms = {
  invoice_date: Date;
  skonto_percent?: Prisma.Decimal.Value | null;
  skonto_deadline?: Date | null;
};

/** Largest Skonto the terms of the bill allow: total x percent, rounded to cents, plus 0.01 rounding slack. */
export function maxSkonto(
  total: Prisma.Decimal.Value,
  percent: Prisma.Decimal.Value | null | undefined,
): Decimal {
  if (percent == null) return new Decimal(0);
  return new Decimal(total)
    .times(percent)
    .div(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .plus('0.01');
}

/** True when the Skonto of this payment goes beyond rate or deadline of the bill (earlier Skonto counts). */
export function skontoViolatesTerms(
  invoice: InvoicePaymentTerms & { total_amount: Prisma.Decimal.Value },
  earlierDiscount: Decimal,
  discount: Decimal,
  paidAt: Date,
): boolean {
  if (discount.lte(0)) return false;
  if (invoice.skonto_percent == null) return true;
  const afterDeadline =
    invoice.skonto_deadline != null &&
    paidAt.getTime() > invoice.skonto_deadline.getTime();
  return (
    afterDeadline ||
    earlierDiscount
      .plus(discount)
      .gt(maxSkonto(invoice.total_amount, invoice.skonto_percent))
  );
}

/** Defaults (open amount, today) and validation of a payment request against the bill and its open amount. */
export function resolvePaymentInput(
  dto: RecordPurchaseInvoicePaymentDto,
  invoice: InvoicePaymentTerms,
  open: Decimal,
  now: Date,
): { amount: Decimal; discount: Decimal; paidAt: Date } {
  if (dto.amount == null) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.AMOUNT_INVALID,
      'The payment amount is required.',
    );
  }
  const amount = new Decimal(dto.amount);
  const discount = new Decimal(dto.discountAmount ?? 0);
  if (amount.lt(0) || discount.lt(0) || amount.plus(discount).lte(0)) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.AMOUNT_INVALID,
      'The payment amount must be positive.',
    );
  }
  // Skonto never closes a bill without money flowing.
  if (amount.lte(0)) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.AMOUNT_INVALID,
      'A payment with Skonto needs an amount greater than 0.',
    );
  }
  if (amount.plus(discount).gt(open)) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.EXCEEDS_OPEN,
      'The payment exceeds the open amount of the bill.',
    );
  }
  if (dto.paidAt !== undefined && !isFullIsoDay(dto.paidAt)) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.DATE_INVALID,
      'The payment date is invalid.',
    );
  }
  // Without a date it is today in the company's time zone, which is always open (AUT-4614).
  const paidAt = toPaymentDate(dto.paidAt, now);
  if (Number.isNaN(paidAt.getTime())) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.DATE_INVALID,
      'The payment date is invalid.',
    );
  }
  // One day of slack: a client ahead of UTC may already be on the next calendar day.
  if (paidAt.getTime() > toPaymentDate(undefined, now).getTime() + 86_400_000) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.DATE_INVALID,
      'The payment date must not be in the future.',
    );
  }
  const invoiceDay = toPaymentDate(invoice.invoice_date.toISOString(), now);
  if (paidAt.getTime() < invoiceDay.getTime()) {
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.DATE_INVALID,
      'The payment date must not be before the invoice date.',
    );
  }
  return { amount, discount, paidAt };
}

/**
 * Day of a cancellation (AUT-4614): today in the company's time zone unless given, never in the future and not
 * before the payment. `cancelledAt` is the instant to store; a past day is stored at noon UTC to stay on that day.
 */
export function resolveCancellation(
  cancelledOn: string | undefined,
  paidAt: Date,
  now: Date,
): { day: Date; cancelledAt: Date } {
  const invalid = (): never =>
    reject(
      PURCHASE_PAYMENT_ERROR_CODES.CANCEL_DATE_INVALID,
      'The cancellation day is invalid, in the future or before the payment day.',
    );
  if (cancelledOn !== undefined && !isFullIsoDay(cancelledOn)) invalid();
  const today = calendarDateInTimeZone(now);
  const iso = cancelledOn?.slice(0, 10) ?? today;
  const day = toPaymentDate(iso, now);
  const paidDay = paidAt.toISOString().slice(0, 10);
  // A payment may carry tomorrow's date (client slack); it can still be cancelled today.
  const earliest = paidDay < today ? paidDay : today;
  if (Number.isNaN(day.getTime()) || iso > today || iso < earliest) invalid();
  return {
    day,
    cancelledAt: iso === today ? now : new Date(`${iso}T12:00:00.000Z`),
  };
}
