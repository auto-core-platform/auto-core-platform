import { InvoiceTaxMode, Prisma } from '@prisma/client';
import {
  isIssuedInvoiceSnapshot,
  type IssuedInvoiceSnapshot,
} from '../../invoices/invoice-snapshot-v3.js';
import { isCreditNoteSnapshotV2 } from '../accounting-export/accounting-export-booking-rows.js';
import {
  allocationFor,
  allocationsOf,
  cents,
  containedTax,
  remainingMarginTax,
  splitByRate,
  taxLine,
  ZERO,
  type WriteOffInvoice,
  type WriteOffTax,
  type WriteOffTaxLine,
} from './write-off-tax.js';

export type BadDebtInvoice = WriteOffInvoice & {
  standing: WriteOffTaxLine[];
};

type Open = { rate: Prisma.Decimal; gross: Prisma.Decimal; tax: Prisma.Decimal };

type Line = { rate: string; gross: string; tax: string };

const decimal = (value: string | number) => new Prisma.Decimal(value);

/** Adds the lines of one rate up; `sign` -1 takes them away. */
function addLines(
  buckets: Map<string, Open>,
  lines: readonly Line[],
  sign: 1 | -1,
) {
  for (const line of lines) {
    const rate = decimal(line.rate);
    const key = rate.toFixed(2);
    const bucket = buckets.get(key) ?? { rate, gross: ZERO, tax: ZERO };
    buckets.set(key, {
      rate,
      gross: bucket.gross.plus(decimal(line.gross).mul(sign)),
      tax: bucket.tax.plus(decimal(line.tax).mul(sign)),
    });
  }
  return buckets;
}

/** What is still invoiced per rate: invoice less credit notes less what is written off already. */
function openByRate(
  invoice: BadDebtInvoice,
  snapshot: IssuedInvoiceSnapshot,
): Open[] {
  const buckets = addLines(new Map(), snapshot.tax_breakdown, 1);
  for (const creditNote of invoice.credit_notes) {
    if (isCreditNoteSnapshotV2(creditNote.snapshot)) {
      addLines(buckets, creditNote.snapshot.tax_breakdown, -1);
    }
  }
  addLines(buckets, invoice.standing, -1);
  return [...buckets.values()].filter(({ gross }) => gross.gt(0));
}

/** Splits `amount` over the rates by their gross; the whole rest takes exactly its VAT. */
function splitOpen(amount: Prisma.Decimal, open: Open[]) {
  const total = open.reduce((sum, { gross }) => sum.plus(gross), ZERO);
  return splitByRate(amount, open).map(({ rate, gross }) => {
    const bucket = open.find((candidate) => candidate.rate.equals(rate))!;
    const tax = amount.equals(total)
      ? bucket.tax
      : cents(gross.mul(bucket.tax).div(bucket.gross));
    return { rate, gross, tax };
  });
}

function total(lines: WriteOffTaxLine[], amount: Prisma.Decimal): WriteOffTax {
  const tax = lines.reduce((sum, line) => sum.plus(line.tax), ZERO);
  return { net: amount.minus(tax), tax, lines };
}

/** Differential taxation (§ 24): only the VAT of the margin is corrected, and the margin is lost first. */
function marginWriteOff(
  amount: Prisma.Decimal,
  invoice: BadDebtInvoice,
  snapshot: IssuedInvoiceSnapshot,
): WriteOffTax | null {
  if (!snapshot.margin) return null;
  const rate = decimal(snapshot.margin.tax_rate);
  const tax = Prisma.Decimal.min(
    containedTax(amount, rate),
    remainingMarginTax(invoice, snapshot.margin.margin_tax),
  );
  const allocation = allocationFor(allocationsOf(invoice, snapshot), null);
  return total([taxLine(amount, tax, rate, true, allocation)], amount);
}

/**
 * VAT correction of an uncollectable gross amount (§ 16 (3) UStG AT, § 17 (2) Nr. 1 UStG DE). Null when the
 * invoice carries no frozen VAT facts or the amount is more than those facts still hold.
 */
export function computeBadDebtTax(
  amount: Prisma.Decimal,
  invoice: BadDebtInvoice,
): WriteOffTax | null {
  const { snapshot } = invoice;
  if (!isIssuedInvoiceSnapshot(snapshot)) return null;
  if (snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) {
    return marginWriteOff(amount, invoice, snapshot);
  }
  const open = openByRate(invoice, snapshot);
  if (!open.length) return null;
  const allocations = allocationsOf(invoice, snapshot);
  return total(
    splitOpen(amount, open).map(({ rate, gross, tax }) =>
      taxLine(gross, tax, rate, false, allocationFor(allocations, rate)),
    ),
    amount,
  );
}

const negate = (line: WriteOffTaxLine): WriteOffTaxLine => ({
  ...line,
  net: decimal(line.net).negated().toFixed(2),
  tax: decimal(line.tax).negated().toFixed(2),
  gross: decimal(line.gross).negated().toFixed(2),
});

/** VAT that returns with money on a margin invoice: what the rest still written off no longer carries. */
function recoveredMargin(
  amount: Prisma.Decimal,
  standing: WriteOffTaxLine[],
): WriteOffTaxLine[] {
  const gross = standing.reduce((sum, line) => sum.plus(line.gross), ZERO);
  const tax = standing.reduce((sum, line) => sum.plus(line.tax), ZERO);
  const rate = decimal(standing[0].rate);
  const kept = Prisma.Decimal.min(containedTax(gross.minus(amount), rate), tax);
  return [
    taxLine(amount, tax.minus(kept), rate, true, standing[0].allocation),
  ];
}

/**
 * The VAT that arises again with money received on a written-off receivable, as negative lines. `standing` are
 * the lines of the standing bad-debt write-offs and of what already came in on them.
 */
export function computeRecoveryTax(
  amount: Prisma.Decimal,
  standing: WriteOffTaxLine[],
): WriteOffTax {
  const open = [...addLines(new Map(), standing, 1).values()].filter(
    ({ gross }) => gross.gt(0),
  );
  const margin = standing.some((line) => line.margin);
  const lines = margin
    ? recoveredMargin(amount, standing)
    : splitOpen(amount, open).map(({ rate, gross, tax }) =>
        taxLine(
          gross,
          tax,
          rate,
          false,
          standing.find((line) => rate.equals(line.rate))?.allocation ?? null,
        ),
      );
  return total(lines.map(negate), amount.negated());
}
