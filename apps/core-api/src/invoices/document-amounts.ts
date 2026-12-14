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
  /** Total minus the sum of the shown line grosses, so the shown lines plus this row add up to the total. */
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
  let shownGross = new Prisma.Decimal(0);
  for (const line of billed) {
    const amounts = standard.get(line.id);
    if (!amounts) continue;
    const net = amounts.net.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const grossPriced = line.grossUnitPrice != null && !net.isZero();
    const gross = grossPriced
      ? line.quantity
          .mul(line.grossUnitPrice ?? 0)
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      : net.add(amounts.tax.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP));
    const shown = { net, tax: gross.sub(net), gross };
    lineAmounts.set(line.id, shown);
    shownGross = shownGross.add(shown.gross);
  }
  const totals = computeStandardInvoiceTotals(billed, null, null);
  return {
    lines: lineAmounts,
    taxBreakdown: computeStandardInvoiceTaxBreakdown(billed, null, null),
    totalNet: totals.totalNet,
    totalTax: totals.totalTax,
    totalGross: totals.totalGross,
    roundingAmount: totals.totalGross.sub(shownGross),
  };
}
