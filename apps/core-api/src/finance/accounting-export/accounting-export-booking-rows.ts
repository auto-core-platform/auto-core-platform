import { taxCaseOfSourceCategoryKey } from '../accounting-profile/accounting-profile.types.js';
import { InvoiceTaxMode, Prisma } from '@prisma/client';
import type { CreditNoteSnapshotV2 } from '../../credit-notes/credit-note-snapshot.js';
import type { InvoiceSnapshotV2TaxBucket } from '../../invoices/invoice-snapshot-v2.js';
import { isIssuedInvoiceSnapshot } from '../../invoices/invoice-snapshot-v3.js';
import {
  isNovaAllocation,
  isPassThroughAllocation,
} from '../accounting-profile/pass-through-allocation.js';
import type { ResolvedAccountingAllocation } from '../accounting-profile/accounting-profile.types.js';
import type {
  AccountingExportAllocationRules,
  AccountingExportRuleIssue,
} from './accounting-export-allocation-rules.js';
import {
  isCreditedDownPaymentLine,
  buildMarginBookingRows,
  isDownPaymentLine,
} from './accounting-export-margin.js';
import { buildTradeInOffsetRows } from './accounting-export-trade-in.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';

export function isCreditNoteSnapshotV2(
  value: unknown,
): value is CreditNoteSnapshotV2 {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as { schema_version?: unknown }).schema_version === 2 &&
    (value as { document_kind?: unknown }).document_kind === 'CREDIT_NOTE'
  );
}

export function parseAllocation(
  value: unknown,
): ResolvedAccountingAllocation | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const allocation = value as ResolvedAccountingAllocation;
  if (
    !allocation.revenueAccount ||
    !allocation.debtorAccount ||
    !allocation.taxMode ||
    !allocation.taxRate ||
    !allocation.countryIso
  ) {
    return null;
  }
  return allocation;
}

/**
 * AUT-4550: money paid for the customer books to its own account with an empty tax code, never as 0 % revenue.
 * A candidate without that account is blocked, so the placeholder never reaches a file.
 */
function contraAccount(
  allocation: ResolvedAccountingAllocation,
  rules: AccountingExportAllocationRules,
): Pick<AccountingExportBookingRow, 'revenueAccount' | 'roundingSteuercode'> {
  const ownAccount = isPassThroughAllocation(allocation)
    ? { account: rules.passThroughAccount }
    : isNovaAllocation(allocation)
      ? { account: rules.novaAccount }
      : null;
  return ownAccount
    ? {
        revenueAccount: ownAccount.account ?? allocation.revenueAccount,
        roundingSteuercode: '',
      }
    : { revenueAccount: allocation.revenueAccount };
}

/** The blocker of a line of money paid for the customer; its rate needs no tax code. */
export function passThroughIssue(
  rules: AccountingExportAllocationRules,
): AccountingExportRuleIssue | null {
  return rules.passThroughAccount
    ? null
    : {
        code: 'PASS_THROUGH_ACCOUNT_MISSING',
        message:
          'The export profile is missing the account for money paid for customers (pass-through account).',
      };
}

/** The blocker of a NoVA line (AUT-4555); it needs no tax code either. */
export function novaIssue(
  rules: AccountingExportAllocationRules,
): AccountingExportRuleIssue | null {
  return rules.novaAccount
    ? null
    : {
        code: 'NOVA_ACCOUNT_MISSING',
        message: 'The export profile is missing the NoVA account.',
      };
}

function rowTaxCase(
  allocation: ResolvedAccountingAllocation,
  snapshot: { tax_case?: { customer_vat_id: string | null } },
) {
  const taxCase = taxCaseOfSourceCategoryKey(allocation.sourceCategoryKey);
  if (!taxCase) return {};
  const vatId = snapshot.tax_case?.customer_vat_id?.replace(/\s/g, '');
  return { taxCase, ...(vatId ? { customerVatId: vatId.toUpperCase() } : {}) };
}

export function buildBookingText(input: {
  documentKind: 'INVOICE' | 'CREDIT_NOTE';
  documentNumber: string;
  originalInvoiceNumber?: string;
}): string {
  const base =
    input.documentKind === 'CREDIT_NOTE' && input.originalInvoiceNumber
      ? `Gutschrift ${input.documentNumber} zu ${input.originalInvoiceNumber}`
      : input.documentKind === 'CREDIT_NOTE'
        ? `Gutschrift ${input.documentNumber}`
        : `Rechnung ${input.documentNumber}`;
  return base.slice(0, 60);
}

const isTaxOnlyRow = (row: AccountingExportBookingRow) =>
  Number(row.net) === 0 && Number(row.tax) !== 0;

function reconcileRowsWithTaxBreakdown(
  rows: AccountingExportBookingRow[],
  taxBreakdown: readonly InvoiceSnapshotV2TaxBucket[] | undefined,
): AccountingExportBookingRow[] {
  if (!taxBreakdown?.length || rows.length === 0) {
    return rows;
  }

  const adjusted = rows.map((row) => ({ ...row }));
  // AUT-644: an Altteil VAT row (tax without net) is exact and takes no part in the rounding.
  const bucketTaxByRate = new Map<string, Prisma.Decimal>(
    taxBreakdown.map((bucket) => [
      new Prisma.Decimal(bucket.rate).toFixed(2),
      new Prisma.Decimal(bucket.tax).sub(bucket.core_tax ?? 0),
    ]),
  );

  const indicesByRate = new Map<string, number[]>();
  adjusted.forEach((row, index) => {
    if (isTaxOnlyRow(row)) return;
    const rateKey = new Prisma.Decimal(row.taxRate).toFixed(2);
    indicesByRate.set(rateKey, [...(indicesByRate.get(rateKey) ?? []), index]);
  });

  for (const [rateKey, indices] of indicesByRate.entries()) {
    const targetTax = bucketTaxByRate.get(rateKey);
    if (targetTax === undefined) continue;

    const currentTax = indices.reduce(
      (sum, idx) => sum.add(new Prisma.Decimal(adjusted[idx].tax)),
      new Prisma.Decimal(0),
    );
    const diff = targetTax.sub(currentTax);
    if (diff.isZero()) continue;

    const step = diff.gt(0)
      ? new Prisma.Decimal('0.01')
      : new Prisma.Decimal('-0.01');
    let remaining = diff.abs();
    const rate = new Prisma.Decimal(rateKey);

    const ranked = [...indices].sort((leftIdx, rightIdx) => {
      const left = adjusted[leftIdx];
      const right = adjusted[rightIdx];
      const leftResidual = new Prisma.Decimal(left.net)
        .mul(rate)
        .div(100)
        .sub(new Prisma.Decimal(left.tax));
      const rightResidual = new Prisma.Decimal(right.net)
        .mul(rate)
        .div(100)
        .sub(new Prisma.Decimal(right.tax));
      const cmp = diff.gt(0)
        ? rightResidual.comparedTo(leftResidual)
        : leftResidual.comparedTo(rightResidual);
      return cmp !== 0 ? cmp : left.lineId.localeCompare(right.lineId);
    });

    for (const idx of ranked) {
      if (remaining.lte(0)) break;
      const row = adjusted[idx];
      const nextTax = new Prisma.Decimal(row.tax).add(step);
      const nextGross = new Prisma.Decimal(row.net).add(nextTax);
      row.tax = nextTax.toFixed(2);
      row.gross = nextGross.toFixed(2);
      remaining = remaining.sub(step.abs());
    }
  }

  return adjusted;
}

/**
 * A negative line (Altteilpfand, Nachlass) is booked with positive amounts on the
 * opposite side, so the file carries no minus sign (AUT-2942).
 */
export function reverseNegativeLines(
  rows: AccountingExportBookingRow[],
): AccountingExportBookingRow[] {
  return rows.map((row) => {
    if (!row.gross.startsWith('-')) {
      return row;
    }
    return {
      ...row,
      polarity: row.polarity === 'S' ? 'H' : 'S',
      net: new Prisma.Decimal(row.net).abs().toFixed(2),
      tax: new Prisma.Decimal(row.tax).abs().toFixed(2),
      gross: new Prisma.Decimal(row.gross).abs().toFixed(2),
      lineReversed: true,
    };
  });
}

function finalizeRows(
  rows: AccountingExportBookingRow[],
  snapshot: {
    tax_mode: InvoiceTaxMode;
    tax_breakdown?: readonly InvoiceSnapshotV2TaxBucket[];
  },
): AccountingExportBookingRow[] {
  return reverseNegativeLines(
    snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME
      ? rows
      : reconcileRowsWithTaxBreakdown(rows, snapshot.tax_breakdown),
  );
}

export function buildInvoiceRows(
  invoice: {
    id: string;
    invoice_number: string | null;
    snapshot: unknown;
    items: { id: string; accounting_snapshot: unknown }[];
  },
  documentDate: string,
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  if (!isIssuedInvoiceSnapshot(invoice.snapshot) || !invoice.invoice_number) {
    return [];
  }

  const snapshot = invoice.snapshot;
  const rows: AccountingExportBookingRow[] = [];

  for (const item of invoice.items) {
    const snapshotItem = snapshot.items.find((line) => line.id === item.id);
    const allocation =
      parseAllocation(item.accounting_snapshot) ??
      parseAllocation(snapshotItem?.accounting_allocation);
    const gross = snapshotItem?.gross;
    if (!allocation || !gross || gross === '0.00') {
      continue;
    }

    // AUT-3338: the margin VAT of a down payment was booked with its receipt; only its sale is taken back.
    if (
      snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME &&
      isDownPaymentLine(snapshot, item.id)
    ) {
      rows.push({
        documentId: invoice.id,
        documentKind: 'INVOICE',
        documentNumber: invoice.invoice_number,
        documentDate,
        lineId: item.id,
        polarity: 'S',
        net: gross,
        tax: '0.00',
        taxRate: '0.00',
        gross,
        debtorAccount: allocation.debtorAccount,
        revenueAccount: allocation.revenueAccount,
        buKey: null,
        bookingText: buildBookingText({
          documentKind: 'INVOICE',
          documentNumber: invoice.invoice_number,
        }),
      });
      continue;
    }

    if (snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) {
      rows.push(
        ...buildMarginBookingRows({
          base: {
            documentId: invoice.id,
            documentKind: 'INVOICE',
            documentNumber: invoice.invoice_number,
            documentDate,
            lineId: item.id,
            bookingText: buildBookingText({
              documentKind: 'INVOICE',
              documentNumber: invoice.invoice_number,
            }),
          },
          polarity: 'S',
          gross,
          margin: snapshot.margin,
          revenueAccount: allocation.revenueAccount,
          debtorAccount: allocation.debtorAccount,
          vatAccount: rules.marginScheme.vatAccount,
          tradeInAccount: rules.marginScheme.tradeInAccount,
        }),
      );
      continue;
    }

    rows.push({
      documentId: invoice.id,
      documentKind: 'INVOICE',
      documentNumber: invoice.invoice_number,
      documentDate,
      lineId: item.id,
      polarity: 'S',
      net: snapshotItem.net,
      tax: snapshotItem.tax,
      taxRate: allocation.taxRate,
      gross,
      debtorAccount: allocation.debtorAccount,
      ...contraAccount(allocation, rules),
      buKey: allocation.taxTreatment === 'manual_bu' ? allocation.buKey : null,
      ...rowTaxCase(allocation, snapshot),
      bookingText: buildBookingText({
        documentKind: 'INVOICE',
        documentNumber: invoice.invoice_number,
      }),
    });
  }

  // Appended after the tax reconciliation: the offset carries no VAT and must not take part in it.
  return [
    ...finalizeRows(rows, snapshot),
    ...reverseNegativeLines(
      buildTradeInOffsetRows(
        invoice.id,
        snapshot,
        rows[0],
        rules.marginScheme.tradeInAccount,
      ),
    ),
  ];
}

function creditLineRows(
  creditNote: {
    id: string;
    number: string;
    original_invoice?: { snapshot?: unknown } | null;
  },
  snapshot: CreditNoteSnapshotV2,
  item: CreditNoteSnapshotV2['items'][number],
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  const allocation = parseAllocation(item.accounting_allocation);
  if (!allocation || item.gross === '0.00') {
    return [];
  }

  const base = {
    documentId: creditNote.id,
    documentKind: 'CREDIT_NOTE' as const,
    documentNumber: creditNote.number,
    documentDate: snapshot.date,
    lineId: item.id,
    bookingText: buildBookingText({
      documentKind: 'CREDIT_NOTE',
      documentNumber: creditNote.number,
      originalInvoiceNumber: snapshot.original_document.number,
    }),
    originalInvoiceNumber: snapshot.original_document.number,
  };
  // AUT-3338: taking back a deduction reverses its row only; it carried no margin VAT of its own.
  const margin = snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME;
  if (margin && !isCreditedDownPaymentLine(creditNote, item)) {
    return buildMarginBookingRows({
      base,
      polarity: 'H',
      gross: item.gross,
      margin: snapshot.margin,
      revenueAccount: allocation.revenueAccount,
      debtorAccount: allocation.debtorAccount,
      vatAccount: rules.marginScheme.vatAccount,
      tradeInAccount: rules.marginScheme.tradeInAccount,
    });
  }

  const manualBu = !margin && allocation.taxTreatment === 'manual_bu';
  return [
    {
      ...base,
      polarity: 'H',
      net: margin ? item.gross : item.net,
      tax: margin ? '0.00' : item.tax,
      taxRate: margin ? '0.00' : allocation.taxRate,
      gross: item.gross,
      debtorAccount: allocation.debtorAccount,
      ...contraAccount(allocation, rules),
      buKey: manualBu ? allocation.buKey : null,
      ...(margin ? {} : rowTaxCase(allocation, snapshot)),
    },
  ];
}

export function buildCreditRows(
  creditNote: {
    id: string;
    credit_number: string | null;
    snapshot: unknown;
    original_invoice?: { snapshot?: unknown } | null;
  },
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  const { snapshot, credit_number: number } = creditNote;
  if (!isCreditNoteSnapshotV2(snapshot) || !number) {
    return [];
  }

  const rows = snapshot.items.flatMap((item) =>
    creditLineRows({ ...creditNote, number }, snapshot, item, rules),
  );
  return finalizeRows(rows, snapshot);
}

export type StockAdjustmentCandidateTx = {
  id: string;
  seq: bigint;
  site_id: string;
  quantity: Prisma.Decimal;
  cost_basis: Prisma.Decimal;
  reason: string | null;
  note: string | null;
  reversal_of_transaction_id: string | null;
  reversed_by: { id: string }[];
  item: { sku: string; name: string };
  createdAt: Date;
  /** AUT-4893: date of the stocktake that booked the row. */
  countDate?: Date;
};

function sanitizeStockAdjustmentText(value: string): string {
  return value
    .replace(/[\r\n;"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOCK_ADJUSTMENT_REASON_LABEL: Record<string, string> = {
  INVENTORY_COUNT: 'Inventurdifferenz',
  BREAKAGE: 'Bruch',
  SHRINKAGE: 'Schwund',
  FOUND: 'Fund',
  BOOKING_ERROR: 'Buchungskorrektur',
  OTHER: 'Bestandskorrektur',
};

function stockAdjustmentReasonLabel(reason: string | null): string {
  return (
    STOCK_ADJUSTMENT_REASON_LABEL[reason ?? 'OTHER'] ?? 'Bestandskorrektur'
  );
}

function buildStockAdjustmentBookingText(
  tx: StockAdjustmentCandidateTx,
): string {
  const reasonLabel = tx.countDate
    ? `Inventur per ${tx.countDate.toISOString().slice(0, 10).split('-').reverse().join('.')}`
    : stockAdjustmentReasonLabel(tx.reason);
  const reversalLabel = tx.reversal_of_transaction_id
    ? ' (Storno)'
    : tx.reversed_by.length > 0
      ? ' (storniert)'
      : '';
  const suffix = ` ${reasonLabel}${reversalLabel}`;
  const itemLabel = sanitizeStockAdjustmentText(tx.item.sku || tx.item.name);
  const prefix = 'Bestand ';
  const maxItemLen = Math.max(1, 60 - prefix.length - suffix.length);
  return `${prefix}${itemLabel.slice(0, maxItemLen)}${suffix}`.slice(0, 60);
}

export function buildStockAdjustmentRows(
  tx: StockAdjustmentCandidateTx,
  documentDate: string,
  stockAdjustmentAccount?: string,
  stockAdjustmentStockAccount?: string,
): AccountingExportBookingRow[] {
  const extendedValue = new Prisma.Decimal(tx.quantity)
    .mul(new Prisma.Decimal(tx.cost_basis))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const absAmount = extendedValue.abs().toFixed(2);
  const polarity: 'S' | 'H' = extendedValue.isNegative() ? 'H' : 'S';

  return [
    {
      documentId: tx.id,
      documentKind: 'STOCK_ADJUSTMENT',
      documentNumber: `BV-${tx.seq}`,
      documentDate,
      lineId: tx.id,
      polarity,
      net: absAmount,
      tax: '0.00',
      taxRate: '0.00',
      gross: absAmount,
      // KONTO = Bestandskonto, GEGENKONTO = Bestandsveränderung/Aufwand (AUT-2596).
      debtorAccount: stockAdjustmentStockAccount ?? '',
      revenueAccount: stockAdjustmentAccount ?? '',
      buKey: null,
      bookingText: buildStockAdjustmentBookingText(tx),
    },
  ];
}
