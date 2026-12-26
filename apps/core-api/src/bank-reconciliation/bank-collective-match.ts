import { Prisma, type BankTransaction } from '@prisma/client';
import { COLLECTIVE_REST_LIMIT } from './bank-collective-plan.js';
import { hasInvoiceReference, normalizedName } from './bank-match-score.js';
import {
  payableOpen,
  type PayableDebit,
  type PayableInvoice,
} from './bank-payable-match.js';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

type Numbers = readonly (string | null)[];

const isNamed = (text: string | null, numbers: Numbers) =>
  numbers.some((number) => number && hasInvoiceReference(text ?? '', number));

const sameName = (a: string | null, b: string) =>
  Boolean(a) && normalizedName(a!) === normalizedName(b);

type VendorBill = {
  vendorId: string;
  vendorName: string;
  vendorIbanFingerprint: string | null;
  numbers: Numbers;
};

/** The supplier a debit most likely pays: by payee IBAN, then name, then a bill number in the text. */
export function suggestedVendorId(
  transfer: Pick<
    BankTransaction,
    'remitter_name' | 'remitter_iban_fingerprint' | 'reference_text'
  >,
  bills: readonly VendorBill[],
): string | undefined {
  const iban = transfer.remitter_iban_fingerprint;
  return (
    bills.find((bill) => iban && bill.vendorIbanFingerprint === iban) ??
    bills.find((bill) => sameName(transfer.remitter_name, bill.vendorName)) ??
    bills.find((bill) => isNamed(transfer.reference_text, bill.numbers))
  )?.vendorId;
}

type OptionBill = {
  invoiceId: string;
  numbers: Numbers;
  dueDate: Date;
  open: Decimal;
  discount: Decimal;
};

type OptionCredit = {
  id: string;
  credit_number: string;
  remaining_amount: Decimal;
};

const total = (values: readonly Decimal[]) =>
  values.reduce((sum, value) => sum.plus(value), ZERO);

/** Bills named in the text, else the bills due on the booking day, else none; the user ticks the rest. */
export function preselectCollective(
  transfer: Pick<BankTransaction, 'amount' | 'booking_date' | 'reference_text'>,
  bills: readonly OptionBill[],
  credits: readonly OptionCredit[],
) {
  const named = bills.filter((bill) =>
    isNamed(transfer.reference_text, bill.numbers),
  );
  const day = transfer.booking_date.getTime();
  const due = bills.filter((bill) => bill.dueDate.getTime() === day);
  const picked = named.length ? named : due;
  const preselection = named.length
    ? ('REFERENCE' as const)
    : due.length
      ? ('DUE_DAY' as const)
      : ('NONE' as const);

  const namedCredits = credits.filter((credit) =>
    isNamed(transfer.reference_text, [credit.credit_number]),
  );
  // Unnamed credits are ticked only when they make the sum fit exactly.
  const net = total(picked.map((bill) => bill.open.minus(bill.discount)));
  const allFit = net
    .minus(total(credits.map((credit) => credit.remaining_amount)))
    .equals(transfer.amount);
  return {
    preselection,
    billIds: new Set(picked.map((bill) => bill.invoiceId)),
    creditIds: new Set(
      (allFit ? credits : namedCredits).map((credit) => credit.id),
    ),
  };
}

/**
 * Whether a debit that no single bill explains may still be a collection: the payee is a supplier with at least two
 * open bills that together reach the amount, or the text names two of their bills.
 */
export function looksCollective(
  debit: PayableDebit,
  invoices: readonly PayableInvoice[],
): boolean {
  const vendors = new Map<
    string,
    { open: Decimal; count: number; named: number; payee: boolean }
  >();
  for (const invoice of invoices) {
    const open = payableOpen(invoice);
    if (!open.gt(0)) continue;
    const key = `${invoice.vendorName}|${invoice.vendorIbanFingerprint}`;
    const vendor = vendors.get(key) ?? {
      open: ZERO,
      count: 0,
      named: 0,
      payee:
        (debit.ibanFingerprint !== null &&
          debit.ibanFingerprint === invoice.vendorIbanFingerprint) ||
        sameName(debit.counterpartyName, invoice.vendorName),
    };
    vendor.open = vendor.open.plus(open);
    vendor.count += 1;
    if (
      isNamed(debit.referenceText, [
        invoice.number,
        invoice.vendorInvoiceNumber,
      ])
    ) {
      vendor.named += 1;
    }
    vendors.set(key, vendor);
  }
  return [...vendors.values()].some(
    (vendor) =>
      vendor.named >= 2 ||
      (vendor.payee &&
        vendor.count >= 2 &&
        debit.amount.lte(vendor.open.plus(COLLECTIVE_REST_LIMIT))),
  );
}
