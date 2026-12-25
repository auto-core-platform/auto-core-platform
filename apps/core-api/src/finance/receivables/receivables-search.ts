import type { Prisma } from '@prisma/client';
import { parseSearchAmount } from '../../bank-reconciliation/bank-transaction-search.js';

type SearchableItem = {
  invoiceNumber: string | null;
  customerName: string;
  outstanding: Prisma.Decimal;
};

/**
 * Free-text search of the open items (AUT-2932): every term is part of the invoice number or the
 * customer name, or the whole text is exactly the outstanding amount ("1.889,28", "1889.28").
 */
export function receivableSearchMatcher(
  search: string,
): (item: SearchableItem) => boolean {
  const amount = parseSearchAmount(search);
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  return ({ invoiceNumber, customerName, outstanding }) => {
    if (amount && outstanding.eq(amount)) return true;
    const texts = [invoiceNumber ?? '', customerName].map((text) =>
      text.toLowerCase(),
    );
    return terms.every((term) => texts.some((text) => text.includes(term)));
  };
}
