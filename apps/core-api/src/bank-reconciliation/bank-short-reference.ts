import type { BankTransaction, Prisma } from '@prisma/client';
import {
  loadBankInvoices,
  outstanding,
  type BankInvoice,
} from './bank-matching.query.js';
import {
  runningNumber,
  shortInvoiceNumbers,
} from './bank-reference-evidence.js';

const PAGE_SIZE = 200;

export type ShortReference = 'UNIQUE' | 'AMBIGUOUS';

/** Every open invoice the caller may allocate whose number ends in one of the short numbers. */
async function loadOpenNumbers(
  db: Prisma.TransactionClient,
  scope: Parameters<typeof loadBankInvoices>[1],
  numbers: readonly number[],
) {
  const filter = {
    OR: numbers.map((number) => ({
      invoice_number: { endsWith: String(number) },
    })),
  };
  const found: BankInvoice[] = [];
  let afterId: string | undefined;
  do {
    const page = await loadBankInvoices(db, scope, {
      afterId,
      pageSize: PAGE_SIZE,
      filter,
    });
    found.push(...page);
    afterId = page.length === PAGE_SIZE ? page.at(-1)?.id : undefined;
  } while (afterId);
  return found
    .filter((invoice) => outstanding(invoice).gt(0))
    .map((invoice) => runningNumber(invoice.invoice_number ?? ''));
}

/**
 * AUT-2937: whether "Rechnung 76" in a purpose means this invoice. UNIQUE when exactly one
 * open invoice has that running number, AMBIGUOUS when several years do.
 */
export async function loadShortReferences(
  db: Prisma.TransactionClient,
  scope: Parameters<typeof loadBankInvoices>[1],
  transfers: readonly Pick<BankTransaction, 'reference_text'>[],
) {
  const numbers = [
    ...new Set(
      transfers.flatMap(({ reference_text }) =>
        shortInvoiceNumbers(reference_text),
      ),
    ),
  ];
  const open = numbers.length ? await loadOpenNumbers(db, scope, numbers) : [];
  return (
    reference: string | null,
    invoiceNumber: string,
  ): ShortReference | undefined => {
    const number = runningNumber(invoiceNumber);
    if (number === null) return undefined;
    if (!shortInvoiceNumbers(reference).includes(number)) return undefined;
    return open.filter((other) => other === number).length > 1
      ? 'AMBIGUOUS'
      : 'UNIQUE';
  };
}
