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

type AdjustableLine = { id: string; exactTax: Prisma.Decimal };

function withCents(
  line: DocumentLineAmounts,
  cents: Prisma.Decimal,
): DocumentLineAmounts {
  return {
    net: line.net,
    tax: line.tax.add(cents),
    gross: line.gross.add(cents),
  };
}

/** The net-priced line whose rounding is furthest off in the direction of the correction (largest remainder). */
function pickLineToAdjust(
  lineAmounts: Map<string, DocumentLineAmounts>,
  adjustable: AdjustableLine[],
  step: Prisma.Decimal,
): string {
  let bestId = adjustable[0].id;
  let bestScore: Prisma.Decimal | null = null;
  for (const candidate of adjustable) {
    const overRounded = (lineAmounts.get(candidate.id)?.tax ?? CENT).sub(
      candidate.exactTax,
    );
    const score = step.isNegative() ? overRounded : overRounded.neg();
    if (bestScore === null || score.greaterThan(bestScore)) {
      bestId = candidate.id;
      bestScore = score;
    }
  }
  return bestId;
}

function largestLine(
  lineAmounts: Map<string, DocumentLineAmounts>,
  ids: string[],
): string {
  return ids.reduce((a, b) =>
    (lineAmounts.get(b)?.gross ?? CENT).greaterThan(
      lineAmounts.get(a)?.gross ?? CENT,
    )
      ? b
      : a,
  );
}

/**
 * Per-line VAT is rounded line by line, the invoice total per tax rate. The difference (in cents) is moved onto the
 * net-priced lines whose rounding was furthest off (largest remainder), so the shown line grosses add up to net + VAT.
 * Only when every line is gross-priced, the largest such line takes it.
 */
function reconcileLinesWithTotals(
  lineAmounts: Map<string, DocumentLineAmounts>,
  adjustable: AdjustableLine[],
  grossPriced: string[],
  difference: Prisma.Decimal,
): void {
  const cents = difference.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const step = cents.isNegative() ? CENT.neg() : CENT;
  const stepCount = cents.abs().div(CENT).toNumber();
  const absorber =
    adjustable.length === 0 && grossPriced.length > 0
      ? largestLine(lineAmounts, grossPriced)
      : null;
  for (let i = 0; i < stepCount; i++) {
    const id =
      absorber ??
      (adjustable.length > 0
        ? pickLineToAdjust(lineAmounts, adjustable, step)
        : null);
    const shown = id ? lineAmounts.get(id) : undefined;
    if (!id || !shown) return;
    lineAmounts.set(id, withCents(shown, step));
  }
}
