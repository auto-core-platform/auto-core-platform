import { InvoiceTaxMode, Prisma } from '@prisma/client';
import {
  isIssuedInvoiceSnapshot,
  type IssuedInvoiceSnapshot,
} from '../../invoices/invoice-snapshot-v3.js';
import type { ResolvedAccountingAllocation } from '../accounting-profile/accounting-profile.types.js';
import {
  isCreditNoteSnapshotV2,
  parseAllocation,
} from '../accounting-export/accounting-export-booking-rows.js';

/** One VAT rate of a written-off rest, frozen with the account it lowers. */
export type WriteOffTaxLine = {
  rate: string;
  net: string;
  tax: string;
  gross: string;
  /** Differential taxation (§ 24): `tax` is margin VAT, booked on the margin VAT account. */
  margin: boolean;
  allocation: ResolvedAccountingAllocation | null;
};

export type WriteOffTax = {
  net: Prisma.Decimal;
  tax: Prisma.Decimal;
  lines: WriteOffTaxLine[];
};

export type WriteOffInvoice = {
  snapshot: unknown;
  items: { id: string; accounting_snapshot: unknown }[];
  credit_notes: { snapshot: unknown }[];
  /** AUT-4237: VAT lines of the standing write-offs; what came in on a bad debt later is negative. */
  standing?: WriteOffTaxLine[];
};

export type Bucket = { rate: Prisma.Decimal; gross: Prisma.Decimal };

export const ZERO = new Prisma.Decimal(0);

export const cents = (value: Prisma.Decimal) =>
  value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** VAT contained in a gross amount: 1/6 at 20 %, 19/119 at 19 %. */
export const containedTax = (gross: Prisma.Decimal, rate: Prisma.Decimal) =>
  cents(gross.mul(rate).div(rate.plus(100)));

export function allocationsOf(
  invoice: Pick<WriteOffInvoice, 'items'>,
  snapshot: IssuedInvoiceSnapshot,
) {
  return snapshot.items.flatMap((line) => {
    const item = invoice.items.find(({ id }) => id === line.id);
    const allocation =
      parseAllocation(item?.accounting_snapshot) ??
      parseAllocation(line.accounting_allocation);
    return allocation
      ? [{ allocation, gross: new Prisma.Decimal(line.gross) }]
      : [];
  });
}

/** The account of the largest line with this rate (any line in margin documents). */
export function allocationFor(
  allocations: ReturnType<typeof allocationsOf>,
  rate: Prisma.Decimal | null,
): ResolvedAccountingAllocation | null {
  const matching = allocations
    .filter(({ allocation }) => !rate || rate.equals(allocation.taxRate))
    .sort((left, right) => right.gross.comparedTo(left.gross));
  return matching[0]?.allocation ?? null;
}

/** A line booked without an account takes the one the invoice has since been given (AUT-2899). */
export function fillMissingAllocations(
  lines: WriteOffTaxLine[],
  invoice: Pick<WriteOffInvoice, 'snapshot' | 'items'>,
): WriteOffTaxLine[] {
  const { snapshot } = invoice;
  if (!isIssuedInvoiceSnapshot(snapshot)) return lines;
  const allocations = allocationsOf(invoice, snapshot);
  return lines.map((line) => ({
    ...line,
    allocation:
      line.allocation ??
      allocationFor(
        allocations,
        line.margin ? null : new Prisma.Decimal(line.rate),
      ),
  }));
}

/** Gross per rate that is still invoiced: the invoice minus its finalized credit notes. */
function openBuckets(
  invoice: WriteOffInvoice,
  snapshot: IssuedInvoiceSnapshot,
): Bucket[] {
  const credited = invoice.credit_notes.flatMap((creditNote) =>
    isCreditNoteSnapshotV2(creditNote.snapshot)
      ? creditNote.snapshot.tax_breakdown
      : [],
  );
  return snapshot.tax_breakdown
    .map((bucket) => {
      const rate = new Prisma.Decimal(bucket.rate);
      const gross = credited
        .filter((credit) => rate.equals(credit.rate))
        .reduce(
          (rest, credit) => rest.minus(credit.gross),
          new Prisma.Decimal(bucket.gross),
        );
      return { rate, gross };
    })
    .filter(({ gross }) => gross.gt(0));
}

/** Split by the gross share of each rate; the rounding rest goes to the largest amount. */
export function splitByRate(
  amount: Prisma.Decimal,
  buckets: Bucket[],
): Bucket[] {
  const total = buckets.reduce((sum, { gross }) => sum.plus(gross), ZERO);
  const shares = [...buckets]
    .sort((left, right) => right.gross.comparedTo(left.gross))
    .map(({ rate, gross }) => ({
      rate,
      gross: cents(amount.mul(gross).div(total)),
    }));
  const assigned = shares.reduce((sum, { gross }) => sum.plus(gross), ZERO);
  shares[0].gross = shares[0].gross.plus(amount.minus(assigned));
  return shares.filter(({ gross }) => !gross.isZero());
}

export function taxLine(
  gross: Prisma.Decimal,
  tax: Prisma.Decimal,
  rate: Prisma.Decimal,
  margin: boolean,
  allocation: ResolvedAccountingAllocation | null,
): WriteOffTaxLine {
  return {
    rate: rate.toFixed(2),
    net: gross.minus(tax).toFixed(2),
    tax: tax.toFixed(2),
    gross: gross.toFixed(2),
    margin,
    allocation,
  };
}

export function standingTaxLines(
  writeOffs: readonly { tax_lines: unknown }[] | undefined,
): WriteOffTaxLine[] {
  return (writeOffs ?? []).flatMap((row) => row.tax_lines as WriteOffTaxLine[]);
}

/** Margin VAT that earlier price reductions (AUT-2947) and write-offs have not already taken back. */
export function remainingMarginTax(
  invoice: WriteOffInvoice,
  marginTax: string,
): Prisma.Decimal {
  const rest = invoice.credit_notes.reduce((left, { snapshot }) => {
    const credit = snapshot as { margin?: { margin_tax: string } } | null;
    return left.minus(credit?.margin?.margin_tax ?? 0);
  }, new Prisma.Decimal(marginTax));
  const written = (invoice.standing ?? [])
    .filter((line) => line.margin)
    .reduce((sum, line) => sum.plus(line.tax), ZERO);
  return Prisma.Decimal.max(rest.minus(written), ZERO);
}

function marginLines(
  amount: Prisma.Decimal,
  invoice: WriteOffInvoice,
  snapshot: IssuedInvoiceSnapshot,
  allocations: ReturnType<typeof allocationsOf>,
): WriteOffTaxLine[] | null {
  if (!snapshot.margin) return null;
  const rate = new Prisma.Decimal(snapshot.margin.tax_rate);
  // The margin VAT can drop to 0, never below.
  const tax = Prisma.Decimal.min(
    containedTax(amount, rate),
    remainingMarginTax(invoice, snapshot.margin.margin_tax),
  );
  return [taxLine(amount, tax, rate, true, allocationFor(allocations, null))];
}

function standardLines(
  amount: Prisma.Decimal,
  invoice: WriteOffInvoice,
  snapshot: IssuedInvoiceSnapshot,
): WriteOffTaxLine[] | null {
  const buckets = openBuckets(invoice, snapshot);
  if (!buckets.length) return null;
  const allocations = allocationsOf(invoice, snapshot);
  return splitByRate(amount, buckets).map(({ rate, gross }) =>
    taxLine(
      gross,
      containedTax(gross, rate),
      rate,
      false,
      allocationFor(allocations, rate),
    ),
  );
}

/**
 * VAT correction of a written-off gross amount (AUT-2915, a price reduction under § 16 (1) UStG). Null when the
 * invoice carries no frozen VAT facts, e.g. a taken-over legacy open item.
 */
export function computeWriteOffTax(
  amount: Prisma.Decimal,
  invoice: WriteOffInvoice,
): WriteOffTax | null {
  const { snapshot } = invoice;
  if (!isIssuedInvoiceSnapshot(snapshot)) return null;
  const lines =
    snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME
      ? marginLines(amount, invoice, snapshot, allocationsOf(invoice, snapshot))
      : standardLines(amount, invoice, snapshot);
  if (!lines) return null;
  const tax = lines.reduce((sum, line) => sum.plus(line.tax), ZERO);
  return { net: amount.minus(tax), tax, lines };
}
