import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { viennaToday } from '../finance/receivables/receivables-bucket.js';

export function bankMatchConflict(): ConflictException {
  return new ConflictException({
    code: 'BANK_RECONCILIATION_CONFLICT',
    message:
      'The transfer or invoice changed, or the allocation exceeds the available balance. Refresh and review the amounts.',
  });
}

/** AUT-2546: one fixed code per refusal ground; none carries balances, amounts or ids of other documents. */
export const BANK_ALLOCATION_REFUSAL_CODES = [
  'BANK_INVOICE_NOT_OPEN',
  'BANK_ALLOCATION_EXCEEDS_BALANCE',
  'BANK_ALLOCATION_EXCEEDS_TRANSFER',
  'BANK_ALLOCATION_INVALID_AMOUNT',
  'BANK_SETTLEMENT_PENDING',
  'BANK_FOREIGN_CURRENCY',
] as const;

export function bankInvoiceNotOpen(invoiceStatus: string): ConflictException {
  return new ConflictException({
    code: 'BANK_INVOICE_NOT_OPEN',
    message: 'The invoice is not open for payments.',
    invoiceStatus,
  });
}

export function bankInvoiceNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'BANK_INVOICE_NOT_FOUND',
    message: 'The invoice was not found.',
  });
}

export function bankAllocationExceedsBalance(): ConflictException {
  return new ConflictException({
    code: 'BANK_ALLOCATION_EXCEEDS_BALANCE',
    message: 'The amount is higher than the open balance of the invoice.',
  });
}

export function bankAllocationExceedsTransfer(): ConflictException {
  return new ConflictException({
    code: 'BANK_ALLOCATION_EXCEEDS_TRANSFER',
    message:
      'The amounts are higher than the unallocated part of the transfer.',
  });
}

export function bankAllocationInvalidAmount(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_ALLOCATION_INVALID_AMOUNT',
    message: 'The amount must be greater than zero.',
  });
}

export function bankSettlementPending(): ConflictException {
  return new ConflictException({
    code: 'BANK_SETTLEMENT_PENDING',
    message: 'A settlement of this invoice is still pending.',
  });
}

export function bankForeignCurrency(): ConflictException {
  return new ConflictException({
    code: 'BANK_FOREIGN_CURRENCY',
    message: 'A foreign-currency booking cannot be allocated.',
  });
}

export function bankUndoNotLatest(): ConflictException {
  return new ConflictException({
    code: 'BANK_UNDO_NOT_LATEST',
    message: 'Undo the most recently allocated payment of this invoice first.',
  });
}

export function bankUndoInvoiceChanged(): ConflictException {
  return new ConflictException({
    code: 'BANK_UNDO_INVOICE_CHANGED',
    message:
      'The invoice changed after this allocation. Open it and correct it there.',
  });
}

/** AUT-2913: the invoice already carries a manually recorded transfer of the same amount that is not linked to a statement line. */
export function bankDuplicateManualPayment(): ConflictException {
  return new ConflictException({
    code: 'BANK_DUPLICATE_MANUAL_PAYMENT',
    message:
      'A transfer of this amount was already recorded on the invoice. Link it, or confirm to book the amount a second time.',
  });
}

/** AUT-2913: a linked transfer that an accounting export already contains cannot be unlinked. */
export function bankUnlinkExported(): ConflictException {
  return new ConflictException({
    code: 'BANK_UNLINK_EXPORTED',
    message:
      'The linked transfer was already exported. Correct it on the invoice instead.',
  });
}

export function bankPeriodLocked(
  lockDay?: string,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'BANK_PERIOD_LOCKED',
    message:
      'The booking day is in a locked period. Book the correction in an open one.',
    ...(lockDay ? { lockDay } : {}),
  });
}

export function assertBankVersion(current: number, expected: number) {
  if (current !== expected) throw bankMatchConflict();
}

export function assertAllBankInvoices(actual: number, expected: number) {
  if (actual !== expected) throw bankInvoiceNotFound();
}

export function invalidBankAllocation(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_ALLOCATION_INVALID',
    message: 'BANK_ALLOCATION_INVALID',
  });
}

export function bankStatementEmpty(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_STATEMENT_EMPTY',
    message:
      'The file is empty. Export the bank statement again in camt.053 (XML) format.',
  });
}

export function bankStatementUnsupportedFormat(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_STATEMENT_UNSUPPORTED_FORMAT',
    message:
      'The file is not a valid bank statement. Export it in camt.053 (XML) format, not CSV or PDF.',
  });
}

export function bankStatementUnsupportedEncoding(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_STATEMENT_UNSUPPORTED_ENCODING',
    message:
      'The character encoding of the file is not supported. Export the bank statement again as camt.053 (XML) in UTF-8.',
  });
}

export function bankStatementUnknownAccount(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_STATEMENT_UNKNOWN_ACCOUNT',
    message:
      'The account of this bank statement is not assigned to a legal entity. Add the IBAN in the legal entity settings.',
  });
}

export function bankStatementAmbiguousAccount(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_STATEMENT_ACCOUNT_AMBIGUOUS',
    message:
      'The bank statement does not match exactly one account and legal entity. Upload one file per account.',
  });
}

export function bankStatementAccountMissing(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_STATEMENT_ACCOUNT_MISSING',
    message:
      'A statement in the file has no account IBAN. Export the statement again from online banking.',
  });
}

export const BANK_STATEMENT_FIELDS = [
  'REFERENCE',
  'DATE',
  'VALUE_DATE',
  'AMOUNT',
  'DIRECTION',
] as const;
export type BankStatementField = (typeof BANK_STATEMENT_FIELDS)[number];

export function bankStatementInvalidEntry(
  entry: number,
  field: BankStatementField,
): BadRequestException {
  return new BadRequestException({
    code: 'BANK_STATEMENT_INVALID_ENTRY',
    message: `Entry ${entry}: ${field.toLowerCase()} is missing or invalid.`,
    entry: String(entry),
    field,
  });
}

export function bankExportNothingNew(): ConflictException {
  return new ConflictException({
    code: 'BANK_EXPORT_NOTHING_NEW',
    message:
      'There are no new allocations or reversals to export for this legal entity.',
  });
}

export function bankFollowUpNotOpen(): ConflictException {
  return new ConflictException({
    code: 'BANK_FOLLOW_UP_NOT_OPEN',
    message:
      'This transfer is no longer in follow-up. Refresh the list to see the current state.',
  });
}

/** A booking dated after today (Europe/Vienna) is not a settled payment yet, so it cannot be allocated to an invoice. */
export function assertBankBookingNotFuture(
  bookingDate: Date,
  now: Date = new Date(),
): void {
  if (bookingDate.toISOString().slice(0, 10) > viennaToday(now)) {
    throw new UnprocessableEntityException({
      code: 'BANK_BOOKING_DATE_IN_FUTURE',
      message: 'A booking dated in the future cannot be allocated yet.',
    });
  }
}

/** AUT-2915: no rest, transfer money left over, or an invoice without frozen VAT facts. */
export function bankWriteOffNotPossible(): ConflictException {
  return new ConflictException({
    code: 'BANK_WRITE_OFF_NOT_POSSIBLE',
    message:
      'The rest cannot be written off: it needs a transfer that is fully allocated and an issued invoice with VAT details.',
  });
}

export function bankWriteOffLimitExceeded(): ConflictException {
  return new ConflictException({
    code: 'BANK_WRITE_OFF_LIMIT_EXCEEDED',
    message:
      'The rest is above the limit for this write-off. Use a credit note or raise the limit in the finance settings.',
  });
}

/** AUT-4617: refusals of a debit that settles several bills; they name the document or the difference. */
export function bankCollectiveOtherParty(number: string): ConflictException {
  return new ConflictException({
    code: 'BANK_COLLECTIVE_OTHER_PARTY',
    message: 'The document belongs to another supplier or company.',
    number,
  });
}

export function bankCollectiveSumMismatch(
  difference: string,
): ConflictException {
  return new ConflictException({
    code: 'BANK_COLLECTIVE_SUM_MISMATCH',
    message: 'The sum of the bills and the debit differ.',
    difference,
  });
}

export function bankCollectiveRestReasonRequired(
  difference: string,
): BadRequestException {
  return new BadRequestException({
    code: 'BANK_COLLECTIVE_REST_REASON_REQUIRED',
    message: 'Writing off the rest needs a reason.',
    difference,
  });
}

export function bankCollectiveBillChanged(number: string): ConflictException {
  return new ConflictException({
    code: 'BANK_COLLECTIVE_BILL_CHANGED',
    message: 'The bill changed or is already paid. Nothing was booked.',
    number,
  });
}

export function bankCollectiveCreditChanged(number: string): ConflictException {
  return new ConflictException({
    code: 'BANK_COLLECTIVE_CREDIT_CHANGED',
    message: 'The credit note changed or is already used. Nothing was booked.',
    number,
  });
}

export function bankCollectiveOnePartial(): BadRequestException {
  return new BadRequestException({
    code: 'BANK_COLLECTIVE_ONE_PARTIAL',
    message: 'Only one bill can be paid in part.',
  });
}
