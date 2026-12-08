import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export function bankMatchConflict(): ConflictException {
  return new ConflictException({
    code: 'BANK_RECONCILIATION_CONFLICT',
    message:
      'The transfer or invoice changed, or the allocation exceeds the available balance. Refresh and review the amounts.',
  });
}

export function assertBankVersion(current: number, expected: number) {
  if (current !== expected) throw bankMatchConflict();
}

export function assertAllBankInvoices(actual: number, expected: number) {
  if (actual !== expected) throw new NotFoundException();
}

export function invalidBankAllocation(): BadRequestException {
  return new BadRequestException();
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
