import { Prisma } from '@prisma/client';
import {
  computeStandardInvoiceBilledLineAmounts,
  computeStandardInvoiceTaxBreakdown,
  computeStandardInvoiceTotals,
  type InvoiceBilledLineInput,
  type InvoiceSnapshotV2TaxBucket,
} from './invoice-snapshot-v2.js';

export type DocumentAmountLineInput = Pick<
  InvoiceBilledLineInput,
  'id' | 'quantity' | 'unitPrice' | 'grossUnitPrice' | 'taxRate'
>;

export type DocumentLineAmounts = {
  net: Prisma.Decimal;
  tax: Prisma.Decimal;
  gross: Prisma.Decimal;
};

export type DocumentAmounts = {
  /** Per input line, in input order; gross-priced lines show quantity × gross price. */
  lines: Map<string, DocumentLineAmounts>;
  taxBreakdown: InvoiceSnapshotV2TaxBucket[];
  totalNet: Prisma.Decimal;
  totalTax: Prisma.Decimal;
  /** The document total: the same number the invoice shows for the same lines. */
  totalGross: Prisma.Decimal;
  /**
   * The invoice's own gross-price rounding (`computeStandardInvoiceTotals`): net + VAT + this row = total. The shown
   * line grosses add up to net + VAT, so the shown lines plus this row add up to the total as well.
   */
  roundingAmount: Prisma.Decimal;
};

/**
 * AUT-2528: one calculation for estimate and invoice. Totals come from `computeStandardInvoiceTotals`
 * (gross price wins, per-rate VAT, gross-price rounding), all in decimal arithmetic.
 */
export function computeDocumentAmounts(
  lines: readonly DocumentAmountLineInput[],
): DocumentAmounts {
  const billed: InvoiceBilledLineInput[] = lines.map((line) => ({
    ...line,
    lineDiscountType: null,
    lineDiscountValue: null,
  }));
  const standard = computeStandardInvoiceBilledLineAmounts(billed, null, null);
  const lineAmounts = new Map<string, DocumentLineAmounts>();
  const adjustable: Array<{ id: string; exactTax: Prisma.Decimal }> = [];
  const grossPriced: string[] = [];
  let shownGross = new Prisma.Decimal(0);
  for (const line of billed) {
    const amounts = standard.get(line.id);
    if (!amounts) continue;
    const net = amounts.net.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const isGrossPriced = line.grossUnitPrice != null && !net.isZero();
    const gross = isGrossPriced
      ? line.quantity
          .mul(line.grossUnitPrice ?? 0)
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      : net.add(amounts.tax.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP));
    lineAmounts.set(line.id, { net, tax: gross.sub(net), gross });
    shownGross = shownGross.add(gross);
    if (isGrossPriced) grossPriced.push(line.id);
    else if (!net.isZero()) {
      adjustable.push({
        id: line.id,
        exactTax: net.mul(line.taxRate).div(100),
      });
    }
  }
  const totals = computeStandardInvoiceTotals(billed, null, null);
  reconcileLinesWithTotals(
    lineAmounts,
    adjustable,
    grossPriced,
    totals.totalNet.add(totals.totalTax).sub(shownGross),
  );
  return {
    lines: lineAmounts,
    taxBreakdown: computeStandardInvoiceTaxBreakdown(billed, null, null),
    totalNet: totals.totalNet,
    totalTax: totals.totalTax,
    totalGross: totals.totalGross,
    roundingAmount: totals.roundingAmount,
  };
}

const CENT = new Prisma.Decimal('0.01');

/**
 * Per-line VAT is rounded line by line, the invoice total per tax rate. The difference (in cents) is moved onto the
 * net-priced lines whose rounding was furthest off (largest remainder), so the shown line grosses add up to net + VAT.
 * Only when every line is gross-priced, the largest such line takes it.
 */
function reconcileLinesWithTotals(
  lineAmounts: Map<string, DocumentLineAmounts>,
  adjustable: Array<{ id: string; exactTax: Prisma.Decimal }>,
  grossPriced: string[],
  difference: Prisma.Decimal,
): void {
  let remaining = difference.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const step = remaining.isNegative() ? CENT.neg() : CENT;
  while (!remaining.isZero() && adjustable.length > 0) {
    // Most over-rounded line when taking a cent off, most under-rounded when adding one.
    let best = adjustable[0];
    let bestScore: Prisma.Decimal | null = null;
    for (const candidate of adjustable) {
      const shown = lineAmounts.get(candidate.id);
      if (!shown) continue;
      const overRounded = shown.tax.sub(candidate.exactTax);
      const score = step.isNegative() ? overRounded : overRounded.neg();
      if (bestScore === null || score.greaterThan(bestScore)) {
        best = candidate;
        bestScore = score;
      }
    }
    const shown = lineAmounts.get(best.id);
    if (!shown) break;
    lineAmounts.set(best.id, {
      net: shown.net,
      tax: shown.tax.add(step),
      gross: shown.gross.add(step),
    });
    remaining = remaining.sub(step);
  }
  if (!remaining.isZero() && grossPriced.length > 0) {
    const target = grossPriced.reduce((a, b) =>
      (lineAmounts.get(b)?.gross ?? CENT).greaterThan(
        lineAmounts.get(a)?.gross ?? CENT,
      )
        ? b
        : a,
    );
    const shown = lineAmounts.get(target);
    if (shown) {
      lineAmounts.set(target, {
        net: shown.net,
        tax: shown.tax.add(remaining),
        gross: shown.gross.add(remaining),
      });
    }
  }
}
