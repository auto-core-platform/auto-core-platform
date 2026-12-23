import { BankTransactionStatus } from '@prisma/client';
import type {
  BankTransactionFilterQueryDto,
  ListBankTransactionsQueryDto,
} from './bank-reconciliation.dto.js';
import {
  bankTransactionSearchWhere,
  bookingDateWhere,
} from './bank-transaction-search.js';

/** With `includePartial` (open list) credits with an unallocated remainder stay listed. */
export function bankStatusWhere(
  query: Pick<ListBankTransactionsQueryDto, 'status'>,
  includePartial: boolean,
): Record<string, unknown> {
  if (!includePartial) return query.status ? { status: query.status } : {};
  return {
    OR: [
      { status: BankTransactionStatus.UNMATCHED },
      { status: BankTransactionStatus.MATCHED, has_open_remainder: true },
    ],
  };
}

export function bankListWhere(
  tenantId: string,
  query: BankTransactionFilterQueryDto,
  statusWhere: Record<string, unknown>,
): Record<string, unknown> {
  return {
    tenant_id: tenantId,
    AND: [
      statusWhere,
      bookingDateWhere(query.dateFrom, query.dateTo),
      ...bankTransactionSearchWhere(query.q),
    ],
    ...(query.legal_entity_id
      ? { legal_entity_id: query.legal_entity_id }
      : {}),
    ...(query.receiving_iban ? { receiving_iban: query.receiving_iban } : {}),
  };
}
