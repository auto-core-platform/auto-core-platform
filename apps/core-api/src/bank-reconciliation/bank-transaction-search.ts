import { escapeLike } from '../common/utils/like-escape.util.js';
import { PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';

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

/** The payments that currently allocate a bank transaction to invoices. */
export const SETTLED_BANK_PAYMENTS = {
  method: PaymentMethod.BANK_TRANSFER,
  status: PaymentStatus.SETTLED,
} as const;

/** The open (not yet allocated) part of a partially allocated transaction. */
export function unallocatedRemainder(row: {
  amount: Prisma.Decimal;
  payments: { amount: Prisma.Decimal }[];
}): Prisma.Decimal {
  return row.payments.reduce((rest, p) => rest.minus(p.amount), row.amount);
}

function searchTerms(q: string | undefined): string[] {
  return (q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, MAX_TERMS);
}

export function hasAmountTerm(q: string | undefined): boolean {
  return searchTerms(q).some((term) => parseSearchAmount(term) !== null);
}

/** Matches the invoice number or customer of an invoice the transaction was allocated to. */
function allocatedInvoiceWhere(
  tenantId: string,
  text: string,
): Prisma.BankTransactionWhereInput {
  const contains = { contains: text, mode: 'insensitive' } as const;
  return {
    payments: {
      some: {
        tenant_id: tenantId,
        ...SETTLED_BANK_PAYMENTS,
        invoice: {
          is: {
            tenant_id: tenantId,
            OR: [
              { invoice_number: contains },
              {
                customer: {
                  is: {
                    tenant_id: tenantId,
                    OR: [
                      { company_name: contains },
                      { first_name: contains },
                      { last_name: contains },
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    },
  };
}

/** Exact amount of the transaction, of one of its allocations or of its open remainder. */
function amountWheres(
  tenantId: string,
  amount: string,
  remainders: BankRemainder[],
): Prisma.BankTransactionWhereInput[] {
  const value = new Prisma.Decimal(amount);
  return [
    { amount: value },
    {
      payments: {
        some: {
          tenant_id: tenantId,
          ...SETTLED_BANK_PAYMENTS,
          amount: value,
        },
      },
    },
    {
      id: {
        in: remainders
          .filter((row) => row.remainder.equals(value))
          .map((row) => row.id),
      },
    },
  ];
}

export type BankRemainder = { id: string; remainder: Prisma.Decimal };

/**
 * Every whitespace separated term must match name, reference, bank reference,
 * the number or customer of an allocated invoice, or (exactly) an amount.
 * Shared by list and summary so both stay in sync.
 */
export function bankTransactionSearchWhere(
  q: string | undefined,
  tenantId: string,
  remainders: BankRemainder[] = [],
): Prisma.BankTransactionWhereInput[] {
  return searchTerms(q).map((term) => {
    const amount = parseSearchAmount(term);
    return {
      OR: [
        { remitter_name: { contains: escapeLike(term), mode: 'insensitive' } },
        { reference_text: { contains: escapeLike(term), mode: 'insensitive' } },
        { bank_ref: { contains: escapeLike(term), mode: 'insensitive' } },
        allocatedInvoiceWhere(tenantId, escapeLike(term)),
        ...(amount ? amountWheres(tenantId, amount, remainders) : []),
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
