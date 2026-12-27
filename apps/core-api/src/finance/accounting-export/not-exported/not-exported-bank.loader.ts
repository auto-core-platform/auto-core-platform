import {
  loadBankCredits,
  type BankCredit,
} from './not-exported-bank-credits.js';
import type { NotExportedItem } from './not-exported-kinds.js';
import type { NotExportedScope } from './not-exported-scope.js';

function bankHref(credit: BankCredit): string {
  const params = new URLSearchParams({
    status: credit.status,
    q: credit.bankRef,
  });
  return `/finance/bank-reconciliation?${params.toString()}`;
}

/** Money received by bank that the booking file does not carry: old open items, ignored credits, rests. */
export async function loadBankCreditItems(
  scope: NotExportedScope,
): Promise<NotExportedItem[]> {
  const credits = await loadBankCredits(scope);
  return credits.flatMap((credit): NotExportedItem[] => {
    const part = credit.notExported;
    // Customer credit is listed by its own loader.
    if (!part || part.kind === 'CUSTOMER_CREDIT') return [];
    return [
      {
        id: part.id,
        kind: part.kind,
        date: credit.date,
        siteId: credit.siteIds[0] ?? null,
        reference: part.reference,
        party: part.party,
        quantity: null,
        amount: part.amount.toFixed(2),
        discount: null,
        reason: part.reason,
        reasonCode: part.reasonCode,
        href: bankHref(credit),
      },
    ];
  });
}
