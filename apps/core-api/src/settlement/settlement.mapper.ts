import {
  InvoiceTaxMode,
  PaymentMethod,
  type BankTransaction,
  type FiscalReceipt,
  type InvoiceWriteOff,
  type LegalEntity,
  type FiscalReceiptState,
  type Invoice,
  type Payment,
  type PaymentStatus,
  type PayoutWay,
  type User,
} from '@prisma/client';
import { resolveInvoiceMarginSchemeLegalNote } from '../invoices/invoice-margin-scheme-legal-note.helpers.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import type { BankDisplayUser } from '../bank-reconciliation/bank-user-display-name.js';

export type FiscalReceiptSummaryDto = {
  id: string;
  providerReceiptId: string;
  receiptType: string;
  state: FiscalReceiptState;
  receiptNumber: string | null;
  timeSignature: number | null;
  cashRegisterSerialNumber: string | null;
  qrCodeData: string | null;
  signed: boolean | null;
  hints: string[] | null;
  providerRequestId: string | null;
};

export type SettlementPaymentSummaryDto = {
  id: string;
  idempotencyKey: string;
  status: PaymentStatus;
  method: string;
  amount: string;
  currency: string;
  externalReceiptNumber: string | null;
  externalReceiptDate: string | null;
  /** Display name of the user who recorded the payment (GET only). */
  recordedByName?: string | null;
  fiscalReceipts: FiscalReceiptSummaryDto[];
};

export type SettlementResponseDto = {
  invoiceId: string;
  invoiceStatus: string;
  rksvMode?: string;
  siteTimezone?: string;
  /** Amount still collectable (gross - finalized credit notes - paid); GET only. */
  outstanding?: string;
  payment: SettlementPaymentSummaryDto | null;
};

function readSignedField(
  response: Record<string, unknown> | null | undefined,
  key: string,
): unknown {
  if (!response) return null;
  return response[key];
}

export function mapFiscalReceiptSummary(
  receipt: FiscalReceipt,
): FiscalReceiptSummaryDto {
  const body = (receipt.response_body ?? null) as Record<
    string,
    unknown
  > | null;
  const hints = readSignedField(body, 'hints');
  return {
    id: receipt.id,
    providerReceiptId: receipt.provider_receipt_id,
    receiptType: receipt.receipt_type,
    state: receipt.state,
    receiptNumber:
      typeof readSignedField(body, 'receipt_number') === 'string'
        ? (readSignedField(body, 'receipt_number') as string)
        : null,
    timeSignature:
      typeof readSignedField(body, 'time_signature') === 'number'
        ? (readSignedField(body, 'time_signature') as number)
        : null,
    cashRegisterSerialNumber:
      typeof readSignedField(body, 'cash_register_serial_number') === 'string'
        ? (readSignedField(body, 'cash_register_serial_number') as string)
        : null,
    qrCodeData:
      typeof readSignedField(body, 'qr_code_data') === 'string'
        ? (readSignedField(body, 'qr_code_data') as string)
        : null,
    signed:
      typeof readSignedField(body, 'signed') === 'boolean'
        ? (readSignedField(body, 'signed') as boolean)
        : null,
    hints: Array.isArray(hints)
      ? hints.filter((entry): entry is string => typeof entry === 'string')
      : null,
    providerRequestId: receipt.provider_request_id,
  };
}

export function userDisplayName(
  user: Pick<User, 'firstName' | 'lastName' | 'email'> | null,
): string | null {
  if (!user) return null;
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  return name || user.email;
}

export function mapSettlementResponse(
  invoice: Invoice,
  payment:
    | (Payment & {
        fiscal_receipts: FiscalReceipt[];
        recorded_by_user?: Pick<
          User,
          'firstName' | 'lastName' | 'email'
        > | null;
      })
    | null,
  options?: { rksvMode?: string; siteTimezone?: string },
): SettlementResponseDto {
  return {
    invoiceId: invoice.id,
    invoiceStatus: invoice.status,
    rksvMode: options?.rksvMode,
    siteTimezone: options?.siteTimezone,
    payment: payment
      ? {
          id: payment.id,
          idempotencyKey: payment.idempotency_key,
          status: payment.status,
          method: payment.method,
          amount: payment.amount.toFixed(2),
          currency: payment.currency,
          externalReceiptNumber: payment.external_receipt_number,
          externalReceiptDate: payment.external_receipt_date
            ? payment.external_receipt_date.toISOString().slice(0, 10)
            : null,
          ...(payment.recorded_by_user !== undefined && {
            recordedByName: userDisplayName(payment.recorded_by_user),
          }),
          fiscalReceipts: payment.fiscal_receipts.map(mapFiscalReceiptSummary),
        }
      : null,
  };
}

type PaymentHistoryRow = Pick<
  Payment,
  | 'id'
  | 'status'
  | 'method'
  | 'amount'
  | 'currency'
  | 'external_receipt_number'
  | 'external_receipt_date'
  | 'bank_transaction_id'
  | 'transfer_date'
  | 'transfer_reference'
  | 'reversal_reason'
  | 'createdAt'
> & {
  payout_way?: PayoutWay | null;
  cash_movement_id?: string | null;
  fiscal_receipts: Pick<FiscalReceipt, 'response_body'>[];
  bank_transaction: Pick<
    BankTransaction,
    'booking_date' | 'bank_ref' | 'status'
  > | null;
  vehicle_deposits?: { id: string }[];
  write_off?:
    | (Pick<
        InvoiceWriteOff,
        | 'id'
        | 'reason'
        | 'amount'
        | 'net'
        | 'tax'
        | 'booked_on'
        | 'reversed_on'
        | 'createdAt'
      > & {
        created_by_user: BankDisplayUser | null;
        legal_entity: Pick<LegalEntity, 'name' | 'vat_id'>;
      })
    | null;
};

const CREDIT_METHODS: PaymentMethod[] = [
  PaymentMethod.CREDIT_REFUND,
  PaymentMethod.CREDIT_OFFSET,
];

/** A bank transfer without a statement row (AUT-2640) and credit movements were recorded by hand. */
function isManualEntry(row: PaymentHistoryRow): boolean {
  if (CREDIT_METHODS.includes(row.method)) return true;
  return (
    row.method === PaymentMethod.BANK_TRANSFER &&
    row.bank_transaction_id === null
  );
}

/** Cash/card: the external Kasse date, else the (Vienna) day the ACP receipt was booked. */
function historyDate(row: PaymentHistoryRow): string | null {
  const date =
    row.bank_transaction?.booking_date ??
    row.transfer_date ??
    row.external_receipt_date;
  if (date) return date.toISOString().slice(0, 10);
  if (row.method === PaymentMethod.TRADE_IN_OFFSET) {
    return viennaToday(row.createdAt);
  }
  return row.fiscal_receipts.length ? viennaToday(row.createdAt) : null;
}

/** Internal bank reference, manual transfer reference or the cash receipt number. */
function historyReference(row: PaymentHistoryRow): string | null {
  const signed = row.fiscal_receipts[0]?.response_body as
    { receipt_number?: unknown } | null | undefined;
  const receiptNumber =
    typeof signed?.receipt_number === 'string' ? signed.receipt_number : null;
  return (
    row.bank_transaction?.bank_ref ??
    row.transfer_reference ??
    row.external_receipt_number ??
    receiptNumber
  );
}

type WriteOffInvoiceFacts = {
  tax_mode: InvoiceTaxMode | null;
  snapshot: unknown;
};

/** AUT-2915: who wrote off which rest, why and with which VAT correction. */
function mapWriteOff(
  writeOff: NonNullable<PaymentHistoryRow['write_off']>,
  invoice: WriteOffInvoiceFacts,
) {
  return {
    // A margin-scheme receipt must not disclose net or VAT to the customer.
    marginScheme: invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME,
    marginSchemeLegalNote: resolveInvoiceMarginSchemeLegalNote(invoice) ?? null,
    id: writeOff.id,
    reason: writeOff.reason,
    amount: writeOff.amount.toFixed(2),
    net: writeOff.net.toFixed(2),
    tax: writeOff.tax.toFixed(2),
    bookedOn: writeOff.booked_on.toISOString().slice(0, 10),
    createdAt: writeOff.createdAt.toISOString(),
    createdByName: userDisplayName(writeOff.created_by_user),
    reversed: writeOff.reversed_on !== null,
    issuerName: writeOff.legal_entity.name,
    issuerVatId: writeOff.legal_entity.vat_id,
  };
}

export function mapPaymentHistoryItem(
  row: PaymentHistoryRow,
  invoice: WriteOffInvoiceFacts,
  reversedByName?: string,
) {
  const manual = isManualEntry(row);
  return {
    id: row.id,
    status: row.status,
    method: row.method,
    ...(row.method === PaymentMethod.CREDIT_REFUND
      ? { payoutWay: row.payout_way ?? null }
      : {}),
    ...(row.cash_movement_id ? { viaRegister: true } : {}),
    amount: row.amount.toFixed(2),
    currency: row.currency,
    manual,
    ...(row.vehicle_deposits?.length ? { deposit: true } : {}),
    bookingDate: historyDate(row),
    reference: historyReference(row),
    bankTransactionId: row.bank_transaction_id,
    bankTransactionStatus: row.bank_transaction?.status ?? null,
    // Hand-recorded rows, including external cash/card payments (AUT-3319).
    reversalReason:
      manual || row.bank_transaction_id === null ? row.reversal_reason : null,
    ...(reversedByName ? { reversedByName } : {}),
    // AUT-4237: money on a written-off receivable is listed with the bad debts, it is no write-off.
    ...(row.write_off && row.write_off.reason !== 'RECOVERY'
      ? { writeOff: mapWriteOff(row.write_off, invoice) }
      : {}),
  };
}
