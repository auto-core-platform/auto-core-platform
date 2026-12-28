import { Prisma } from '@prisma/client';
import { parseSearchAmount } from '../bank-reconciliation/bank-transaction-search.js';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';
import { escapeLike } from '../common/utils/like-escape.util.js';

/** Enough for a pasted line text; later words are ignored. */
const MAX_TERMS = 10;
/** "2 326,80" is one amount, not two words. */
const SPACED_AMOUNT = /(?<![\d.,-])\d{1,3}(?: \d{3})+,\d{1,2}(?!\d)/g;
const GERMAN_DAY = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function searchTerms(search: string): string[] {
  const terms = search
    .replace(SPACED_AMOUNT, (amount) => amount.replaceAll(' ', ''))
    .split(/\s+/)
    .filter((term) => term !== '€');
  return (terms.length > 0 ? terms : [search]).slice(0, MAX_TERMS);
}

/** Midnight UTC of `20.12.2026`, `20.12.26` or `2026-12-20`; null for anything else and for 31.02. */
export function parseSearchDay(term: string): Date | null {
  const german = GERMAN_DAY.exec(term);
  const iso = ISO_DAY.exec(term);
  if (!german && !iso) return null;
  const [year, month, day] = german
    ? [
        german[3].length === 2 ? `20${german[3]}` : german[3],
        german[2],
        german[1],
      ]
    : [iso![1], iso![2], iso![3]];
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
    ? date
    : null;
}

/** AUT-3272: the day as bill date or due date. */
function dayConditions(day: Date): Prisma.PurchaseInvoiceWhereInput[] {
  const range = { gte: day, lt: new Date(day.getTime() + 86_400_000) };
  return [{ invoice_date: range }, { due_date: range }];
}

/**
 * AUT-2346: a numeric word also matches the gross total. `763,20` / `763.20` match exactly, a whole
 * number such as `763` matches every total in that euro (763.00 up to 763.99).
 */
function amountConditions(amount: string): Prisma.PurchaseInvoiceWhereInput[] {
  const value = new Prisma.Decimal(amount);
  if (amount.includes('.')) return [{ total_amount: value }];
  return [{ total_amount: { gte: value, lt: value.plus(1) } }];
}

function textConditions(
  tenantId: string,
  term: string,
): Prisma.PurchaseInvoiceWhereInput[] {
  const contains = {
    contains: escapeLike(term),
    mode: 'insensitive',
  } as const;
  return [
    { vendor_invoice_number: contains },
    { invoice_number: contains },
    { vendor: { name: contains } },
    { lines: { some: { tenant_id: tenantId, description: contains } } },
    orderCondition(tenantId, { order_number: contains }),
  ];
}

/** A bill line billing a line of a matching purchase order. */
function orderCondition(
  tenantId: string,
  order: Prisma.PurchaseOrderWhereInput,
): Prisma.PurchaseInvoiceWhereInput {
  return {
    lines: {
      some: {
        tenant_id: tenantId,
        purchase_order_item: {
          is: {
            tenant_id: tenantId,
            purchase_order: { is: { tenant_id: tenantId, ...order } },
          },
        },
      },
    },
  };
}

/** Numbers without separators: "BO4711" finds "BO-4711", "PO20260008" finds "PO-2026-0008". */
function identifierConditions(
  tenantId: string,
  term: string,
): Prisma.PurchaseInvoiceWhereInput[] {
  const identifier = /\d/.test(term) ? normalizeIdentifier(term) : '';
  if (!identifier) return [];
  const contains = { contains: identifier, mode: 'insensitive' } as const;
  return [
    { number_search: contains },
    orderCondition(tenantId, { order_number_search: contains }),
  ];
}

function termCondition(
  tenantId: string,
  term: string,
): Prisma.PurchaseInvoiceWhereInput {
  const day = parseSearchDay(term);
  const amount = day ? null : parseSearchAmount(term);
  // A date or a decimal amount without its separators would hit unrelated numbers.
  const isValue = day !== null || Boolean(amount?.includes('.'));
  return {
    OR: [
      ...textConditions(tenantId, term),
      ...(isValue ? [] : identifierConditions(tenantId, term)),
      ...(amount ? amountConditions(amount) : []),
      ...(day ? dayConditions(day) : []),
    ],
  };
}

/** Every word must match one field of the bill; shared by list, count, CSV pages and summary. */
export function purchaseInvoiceSearchConditions(
  tenantId: string,
  search: string,
): Prisma.PurchaseInvoiceWhereInput[] {
  return searchTerms(search).map((term) => termCondition(tenantId, term));
}
