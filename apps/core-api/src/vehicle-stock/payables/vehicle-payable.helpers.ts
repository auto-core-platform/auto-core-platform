import { BadRequestException } from '@nestjs/common';
import {
  Prisma,
  type VehicleAcquisitionKind,
  type VehiclePurchaseBillDecision,
  VehiclePurchasePaymentMethod,
} from '@prisma/client';
import { normalizeVendorInvoiceNumber } from '../../purchase/purchase-invoice.helpers.js';
import { payableAmount } from '../bills/vehicle-purchase-bill.helpers.js';
import { viennaIsoDay } from '../gewaehrleistung/gewaehrleistung-status.js';
import { splitLoan, type LoanFacts } from '../loan/vehicle-loan.split.js';

import Decimal = Prisma.Decimal;

export const VEHICLE_PAYABLE_ERROR_CODES = {
  NOT_PAYABLE: 'VEHICLE_PAYABLE_NOT_PAYABLE',
  AMOUNT_INVALID: 'VEHICLE_PAYABLE_AMOUNT_INVALID',
  EXCEEDS_OPEN: 'VEHICLE_PAYABLE_AMOUNT_EXCEEDS_OPEN',
  DATE_INVALID: 'VEHICLE_PAYABLE_DATE_INVALID',
  CASH_NOT_AVAILABLE: 'VEHICLE_PAYABLE_CASH_NOT_AVAILABLE',
  RECEIPT_REQUIRED: 'VEHICLE_PAYABLE_RECEIPT_REQUIRED',
  OFFSET_TARGET_INVALID: 'VEHICLE_PAYABLE_OFFSET_TARGET_INVALID',
  ALREADY_CANCELLED: 'VEHICLE_PAYABLE_PAYMENT_ALREADY_CANCELLED',
  LOAN_AMOUNT_UNKNOWN: 'VEHICLE_PAYABLE_LOAN_AMOUNT_UNKNOWN',
  LOAN_NOT_RECORDED: 'VEHICLE_PAYABLE_LOAN_NOT_RECORDED',
  BANK_ALREADY_PAID: 'VEHICLE_PAYABLE_BANK_ALREADY_PAID',
} as const;

export type VehiclePayableCode =
  (typeof VEHICLE_PAYABLE_ERROR_CODES)[keyof typeof VEHICLE_PAYABLE_ERROR_CODES];

export function rejectPayment(
  code: VehiclePayableCode,
  message: string,
): never {
  throw new BadRequestException({ code, message });
}

export const VEHICLE_PAYABLE_STATUSES = [
  'OPEN',
  'PAID',
  'SETTLED_BY_SALE',
  'BOOKED_AS_BILL',
  'CANCELLED',
  'REFUND_DUE',
] as const;
export type VehiclePayableStatus = (typeof VEHICLE_PAYABLE_STATUSES)[number];

const PRIVATE_DUE_DAYS = 0;
/** Same default as supplier bills without payment terms (AUT-1537). */
const VENDOR_DUE_DAYS = 30;

/** Due day of a received purchase: at once for a private seller, the vendor's terms for a company. */
export function payableDueDate(
  receivedAt: Date,
  vendor: { payment_term_days: number | null } | null,
): Date {
  const days = vendor
    ? (vendor.payment_term_days ?? VENDOR_DUE_DAYS)
    : PRIVATE_DUE_DAYS;
  const due = new Date(`${viennaIsoDay(receivedAt)}T00:00:00.000Z`);
  due.setUTCDate(due.getUTCDate() + days);
  return due;
}

export type PayableFacts = LoanFacts & {
  purchase_price: Prisma.Decimal;
  payable_due_date: Date;
  payable_cancelled_at: Date | null;
  acquisition_kind: VehicleAcquisitionKind;
  payments: readonly {
    amount: Prisma.Decimal;
    cancelled_at: Date | null;
    /** AUT-4601: paid to the bank that financed the car. */
    to_bank?: boolean;
  }[];
  /** AUT-4605: an accepted supplier bill replaces the received price. */
  supplier_bill?: {
    decision: VehiclePurchaseBillDecision;
    difference: Prisma.Decimal;
  } | null;
};

export function paidAmount(payments: PayableFacts['payments']): Decimal {
  return payments
    .filter((payment) => !payment.cancelled_at)
    .reduce((sum, payment) => sum.plus(payment.amount), new Decimal(0));
}

/**
 * The split that still applies. A loan the seller only declared counts until the seller has been paid
 * the whole price, so older payables stay settled.
 */
function liveSplit(purchase: PayableFacts, sellerPaid: Decimal, owed: Decimal) {
  if (!purchase.loan && sellerPaid.gte(owed)) return null;
  return splitLoan(owed, purchase);
}

/** Who is still owed: the seller their own part, the bank the loan (AUT-4601). */
function openParts(purchase: PayableFacts, paid: Decimal, owed: Decimal) {
  const bankPaid = paidAmount(
    purchase.payments.filter((payment) => payment.to_bank),
  );
  const sellerPaid = paid.minus(bankPaid);
  const split = liveSplit(purchase, sellerPaid, owed);
  const zero = new Decimal(0);
  const sellerDue = split ? split.customerShare : owed;
  const bankOpen = bankPaid.gt(0) ? zero : (split?.bankAmount ?? zero);
  return {
    // A trade-in is settled with the sale, so only its bank is still owed.
    sellerOpen:
      purchase.acquisition_kind === 'TRADE_IN'
        ? zero
        : Decimal.max(sellerDue.minus(sellerPaid), zero),
    sellerOverpaid: Decimal.max(sellerPaid.minus(sellerDue), zero),
    bankOpen,
    amountUnknown:
      split !== null && split.bankAmount === null && !bankPaid.gt(0),
  };
}

type OpenParts = ReturnType<typeof openParts>;

function tradeInStatus(parts: OpenParts): VehiclePayableStatus {
  return parts.amountUnknown || parts.bankOpen.gt(0)
    ? 'OPEN'
    : 'SETTLED_BY_SALE';
}

/** Money still to pay comes first: the bank must stay payable even if the seller got too much. */
function directStatus(parts: OpenParts): VehiclePayableStatus {
  if (parts.amountUnknown || parts.sellerOpen.plus(parts.bankOpen).gt(0)) {
    return 'OPEN';
  }
  // A lower bill after the payment: the seller owes the rest back.
  return parts.sellerOverpaid.gt(0) ? 'REFUND_DUE' : 'PAID';
}

function payableStatus(
  purchase: PayableFacts,
  paid: Decimal,
  parts: OpenParts,
  bookedAsBill: boolean,
): VehiclePayableStatus {
  if (purchase.payable_cancelled_at) {
    return paid.gt(0) ? 'REFUND_DUE' : 'CANCELLED';
  }
  // The sale settles a trade-in on its invoice: never open a second time.
  if (purchase.acquisition_kind === 'TRADE_IN') {
    return tradeInStatus(parts);
  }
  // The seller's invoice is already a supplier bill: it is owed (and exported) there.
  if (bookedAsBill) return 'BOOKED_AS_BILL';
  return directStatus(parts);
}

/** Status and open, paid and refund amounts of one payable. */
export function summarizePayable(
  purchase: PayableFacts,
  bookedAsBill: boolean,
  now: Date,
) {
  const paid = paidAmount(purchase.payments);
  const owed = payableAmount(purchase.purchase_price, purchase.supplier_bill);
  const parts = openParts(purchase, paid, owed);
  const status = payableStatus(purchase, paid, parts, bookedAsBill);
  const zero = new Decimal(0);
  const open = status === 'OPEN' ? parts.sellerOpen.plus(parts.bankOpen) : zero;
  let refundDue = zero;
  if (status === 'REFUND_DUE') {
    refundDue = purchase.payable_cancelled_at ? paid : parts.sellerOverpaid;
  }
  return {
    status,
    owed,
    paid,
    open,
    sellerOpen: status === 'OPEN' ? parts.sellerOpen : zero,
    bankOpen: status === 'OPEN' ? parts.bankOpen : zero,
    amountUnknown: status === 'OPEN' && parts.amountUnknown,
    refundDue,
    isOverdue:
      open.gt(0) &&
      purchase.payable_due_date.toISOString().slice(0, 10) < viennaIsoDay(now),
  };
}

/** Key of a seller invoice: one vendor, one number (spacing and case ignored). */
export function billKey(vendorId: string, invoiceNumber: string): string {
  return `${vendorId}|${normalizeVendorInvoiceNumber(invoiceNumber)}`;
}

/** German sites book cash only in the cash register, which does not exist yet (ADR-0057). */
export function allowedPaymentMethods(
  countryIso: string,
  privateSeller: boolean,
): VehiclePurchasePaymentMethod[] {
  return [
    VehiclePurchasePaymentMethod.BANK_TRANSFER,
    ...(countryIso === 'DE' ? [] : [VehiclePurchasePaymentMethod.CASH]),
    ...(privateSeller ? [VehiclePurchasePaymentMethod.OFFSET] : []),
  ];
}

export type PaymentRequest = {
  method: VehiclePurchasePaymentMethod;
  amount: number;
  paidAt: string;
  receiptNumber?: string;
  invoiceId?: string;
  note?: string;
};

/** Amount, date and method of a payment against the open payable. */
export function resolvePayment(
  request: PaymentRequest,
  context: {
    open: Decimal;
    allowed: readonly VehiclePurchasePaymentMethod[];
    today: string;
  },
) {
  const amount = new Decimal(request.amount).toDecimalPlaces(2);
  if (!amount.gt(0)) {
    rejectPayment(
      VEHICLE_PAYABLE_ERROR_CODES.AMOUNT_INVALID,
      'The payment amount must be greater than zero.',
    );
  }
  if (amount.gt(context.open)) {
    rejectPayment(
      VEHICLE_PAYABLE_ERROR_CODES.EXCEEDS_OPEN,
      'The payment exceeds the open amount.',
    );
  }
  const day = request.paidAt.slice(0, 10);
  if (day > context.today) {
    rejectPayment(
      VEHICLE_PAYABLE_ERROR_CODES.DATE_INVALID,
      'The payment date must not be in the future.',
    );
  }
  if (!context.allowed.includes(request.method)) {
    rejectPayment(
      VEHICLE_PAYABLE_ERROR_CODES.CASH_NOT_AVAILABLE,
      'This payment type is not available for this purchase.',
    );
  }
  const receiptNumber = request.receiptNumber?.trim() || null;
  if (request.method === 'CASH' && !receiptNumber) {
    rejectPayment(
      VEHICLE_PAYABLE_ERROR_CODES.RECEIPT_REQUIRED,
      'A cash payment needs the receipt number.',
    );
  }
  return {
    amount,
    paidAt: new Date(`${day}T00:00:00.000Z`),
    receiptNumber: request.method === 'CASH' ? receiptNumber : null,
    note: request.note?.trim() || null,
  };
}
