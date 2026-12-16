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

export function bankUndoNotLatest(): ConflictException {
  return new ConflictException({
    code: 'BANK_UNDO_NOT_LATEST',
    message:
      'A later payment exists on this invoice. Undo the most recently allocated payment first.',
  });
}

export function bankUndoInvoiceChanged(): ConflictException {
  return new ConflictException({
    code: 'BANK_UNDO_INVOICE_CHANGED',
    message:
      'The invoice was changed after this allocation. Open the invoice, review the change and book the correction there.',
  });
}

export function bankPeriodLocked(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'BANK_PERIOD_LOCKED',
    message:
      'The invoice is in a locked fiscal period, so the allocation cannot be undone. Ask your accountant to book the correction in an open period.',
  });
}

export function assertBankVersion(current: number, expected: number) {
  if (current !== expected) throw bankMatchConflict();
}

export function assertAllBankInvoices(actual: number, expected: number) {
  if (actual !== expected) throw new NotFoundException();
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

export function bankStatementInvalidEntry(entry: number): BadRequestException {
  return new BadRequestException({
    code: 'BANK_STATEMENT_INVALID_ENTRY',
    message:
      'An entry in the bank statement is incomplete (reference, date or amount). Check the file with your bank.',
    entry: String(entry),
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
