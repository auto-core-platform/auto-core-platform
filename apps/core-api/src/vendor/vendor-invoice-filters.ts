import { Prisma } from '@prisma/client';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { parseSearchDay } from '../purchase/purchase-invoice-search.js';

const MAX_SEARCH_LENGTH = 200;

export type VendorInvoiceFilters = {
  search?: string;
  from?: string;
  to?: string;
};

/** Bill number (supplier's or ours), with or without separators: "4711", "ER-2026-0001", "er20260001". */
function numberCondition(search: string): Prisma.PurchaseInvoiceWhereInput {
  const contains = {
    contains: escapeLike(search),
    mode: 'insensitive',
  } as const;
  const identifier = normalizeIdentifier(search);
  return {
    OR: [
      { vendor_invoice_number: contains },
      { invoice_number: contains },
      ...(identifier
        ? [
            {
              number_search: {
                contains: identifier,
                mode: 'insensitive' as const,
              },
            },
          ]
        : []),
    ],
  };
}

/** Bill date from the first to the last day, both included; a value that is no date is ignored. */
function dateRange(from?: string, to?: string) {
  const first = from ? parseSearchDay(from) : null;
  const last = to ? parseSearchDay(to) : null;
  if (!first && !last) return undefined;
  return {
    ...(first ? { gte: first } : {}),
    ...(last ? { lt: new Date(last.getTime() + 86_400_000) } : {}),
  };
}

/** Where parts of the supplier's bill history for the number search and the period (AUT-3728). */
export function vendorInvoiceFilterWhere({
  search,
  from,
  to,
}: VendorInvoiceFilters): Prisma.PurchaseInvoiceWhereInput {
  // A repeated query parameter arrives as an array, whatever the type says: treated as not sent.
  const term =
    typeof search === 'string'
      ? search.trim().slice(0, MAX_SEARCH_LENGTH)
      : undefined;
  const invoiceDate = dateRange(from, to);
  return {
    ...(term ? { AND: [numberCondition(term)] } : {}),
    ...(invoiceDate ? { invoice_date: invoiceDate } : {}),
  };
}
