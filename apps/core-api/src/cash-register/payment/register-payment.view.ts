import {
  CashMovementState,
  CashReceiptEventKind,
  FiscalRegisterEnv,
  LegalEntityCountry,
  Prisma,
} from '@prisma/client';
import type { AtSignedReceipt } from '../austria/at-sign-body.js';
import type { RegisterPaymentDto } from './dto/register-payment.dto.js';
import { sumOf } from './payment-allocation.js';
import type {
  ReceiptSnapshot,
  StoredTseTransaction,
} from './receipt-snapshot.js';

export const MOVEMENT_VIEW_INCLUDE = {
  register: { select: { name: true, env: true } },
  tenders: true,
  lines: {
    include: {
      invoice: { select: { invoice_number: true } },
      credit_note: { select: { original_invoice_id: true } },
    },
  },
  corrections: { select: { signing_state: true } },
  receipt_events: { select: { kind: true } },
} satisfies Prisma.CashMovementInclude;

export type ViewedMovement = Prisma.CashMovementGetPayload<{
  include: typeof MOVEMENT_VIEW_INCLUDE;
}>;

/** A movement that ended with money: it has a receipt. */
export function hasReceipt(state: CashMovementState): boolean {
  return (
    state === CashMovementState.SIGNED ||
    state === CashMovementState.UNSIGNED_TSE_FAILURE ||
    state === CashMovementState.UNSIGNED_REPLAY_PENDING
  );
}

/** Austrian receipts print this text, also as their QR code (AUT-4499). */
export const AT_SIGNATURE_FAILED_TEXT = 'Sicherheitseinrichtung ausgefallen';

type Signature = Pick<
  ViewedMovement,
  'country' | 'signing_state' | 'response_body'
>;

/** No signature on the receipt: the TSE failed, or the Austrian security unit did. */
export function signatureFailed(movement: Signature): boolean {
  return (
    movement.signing_state === CashMovementState.UNSIGNED_TSE_FAILURE ||
    movement.signing_state === CashMovementState.UNSIGNED_REPLAY_PENDING ||
    (movement.country === LegalEntityCountry.AT &&
      (movement.response_body as AtSignedReceipt | null)?.signed === false)
  );
}

function qrCodeData(
  movement: Signature,
  tse: StoredTseTransaction | null,
): string | null {
  if (movement.country !== LegalEntityCountry.AT) {
    return tse?.qrCodeData ?? null;
  }
  if (movement.signing_state === CashMovementState.UNSIGNED_REPLAY_PENDING) {
    return AT_SIGNATURE_FAILED_TEXT;
  }
  return (
    (movement.response_body as AtSignedReceipt | null)?.qr_code_data ?? null
  );
}

export function toRegisterPaymentDto(
  movement: ViewedMovement,
): RegisterPaymentDto {
  const snapshot = movement.request_body as ReceiptSnapshot | null;
  const tse = movement.response_body as StoredTseTransaction | null;
  const amountOf = (kind: 'CASH' | 'CARD') =>
    sumOf(
      movement.tenders
        .filter((tender) => tender.kind === kind)
        .map((tender) => tender.amount),
    ).toFixed(2);
  const offers = movement.receipt_events.map((event) => event.kind);
  return {
    id: movement.id,
    number: movement.number,
    registerName: movement.register.name,
    state: movement.signing_state,
    createdAt: movement.createdAt.toISOString(),
    invoices: movement.lines.map((line) => ({
      invoiceId: line.invoice_id ?? line.credit_note?.original_invoice_id ?? '',
      invoiceNumber:
        line.invoice?.invoice_number ??
        line.old_document_number ??
        line.accounting_credit_note_number ??
        '',
      amount: line.amount.toFixed(2),
    })),
    total: sumOf(movement.tenders.map((tender) => tender.amount)).toFixed(2),
    cash: amountOf('CASH'),
    card: amountOf('CARD'),
    change: snapshot?.change ?? null,
    qrCodeData: qrCodeData(movement, tse),
    signatureFailed: signatureFailed(movement),
    testEnvironment: movement.register.env === FiscalRegisterEnv.TEST,
    country: movement.country,
    zeroReceipt: snapshot?.zeroReceipt === true,
    isCorrection: movement.corrects_movement_id !== null,
    corrected: movement.corrections.length > 0,
    receiptOffered: offers.some(
      (kind) => kind !== CashReceiptEventKind.PRINTER_BROKEN,
    ),
    printed: offers.includes(CashReceiptEventKind.PRINTED),
  };
}
