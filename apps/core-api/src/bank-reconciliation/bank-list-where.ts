import { BankTransactionStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  BankTransactionFilterQueryDto,
  ListBankTransactionsQueryDto,
} from './bank-reconciliation.dto.js';
import {
  bankTransactionSearchWhere,
  bookingDateWhere,
  hasAmountTerm,
  SETTLED_BANK_PAYMENTS,
  unallocatedRemainder,
  type BankRemainder,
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
  remainders: BankRemainder[],
  legalEntityIds: readonly string[],
): Record<string, unknown> {
  return {
    tenant_id: tenantId,
    AND: [
      { legal_entity_id: { in: [...legalEntityIds] } },
      statusWhere,
      bookingDateWhere(query.dateFrom, query.dateTo),
      ...bankTransactionSearchWhere(query.q, tenantId, remainders),
    ],
    ...(query.legal_entity_id
      ? { legal_entity_id: query.legal_entity_id }
      : {}),
    ...(query.receiving_iban ? { receiving_iban: query.receiving_iban } : {}),
    ...(query.transaction_id ? { id: query.transaction_id } : {}),
  };
}

/** Open remainders are computed, so an amount search needs them up front. */
export async function loadSearchRemainders(
  db: PrismaService,
  tenantId: string,
  q: string | undefined,
): Promise<BankRemainder[]> {
  if (!hasAmountTerm(q)) return [];
  const rows = await db.bankTransaction.findMany({
    where: { tenant_id: tenantId, has_open_remainder: true },
    select: {
      id: true,
      amount: true,
      payments: {
        where: { tenant_id: tenantId, ...SETTLED_BANK_PAYMENTS },
        select: { amount: true },
      },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    remainder: unallocatedRemainder(row),
  }));
}
