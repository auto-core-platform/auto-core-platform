import { escapeLike } from '../common/utils/like-escape.util.js';
import { Prisma } from '@prisma/client';

const MAX_TERMS = 5;
const PLAIN_AMOUNT = /^\d+(?:[.,]\d{1,2})?$/;
const DE_AMOUNT = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/;

/** "250", "250,00", "250.5", "2.326,80", "€ 2.326,80" and "2 326,80" -> decimal string, otherwise null. */
export function parseSearchAmount(term: string): string | null {
  const compact = term.replace(/[\s€]/g, '');
  if (DE_AMOUNT.test(compact))
    return compact.replace(/\./g, '').replace(',', '.');
  if (PLAIN_AMOUNT.test(compact)) return compact.replace(',', '.');
  return null;
}

/**
 * Every whitespace separated term must match name, reference, bank reference
 * or (exactly) the amount. Shared by list and summary so both stay in sync.
 */
export function bankTransactionSearchWhere(
  q: string | undefined,
): Prisma.BankTransactionWhereInput[] {
  const terms = (q ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_TERMS);
  return terms.map((term) => {
    const amount = parseSearchAmount(term);
    return {
      OR: [
        { remitter_name: { contains: escapeLike(term), mode: 'insensitive' } },
        { reference_text: { contains: escapeLike(term), mode: 'insensitive' } },
        { bank_ref: { contains: escapeLike(term), mode: 'insensitive' } },
        ...(amount ? [{ amount: new Prisma.Decimal(amount) }] : []),
      ],
    };
  });
}

export function bookingDateWhere(
  dateFrom: string | undefined,
  dateTo: string | undefined,
): Prisma.BankTransactionWhereInput {
  if (!dateFrom && !dateTo) return {};
  return {
    booking_date: {
      ...(dateFrom ? { gte: new Date(`${dateFrom}T00:00:00.000Z`) } : {}),
      ...(dateTo ? { lte: new Date(`${dateTo}T00:00:00.000Z`) } : {}),
    },
  };
}
