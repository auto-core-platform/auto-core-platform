import { InvoiceTaxMode } from '@prisma/client';
import type {
  AccountingExportAllocationRules,
  AccountingExportRuleIssue,
} from './accounting-export-allocation-rules.js';
import { TRADE_IN_ACCOUNT_MISSING_MESSAGE } from './accounting-export-margin.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';

const PROFILE_UNSUPPORTED_MESSAGE =
  'Invoices with a trade-in are not supported by the active export profile.';

/**
 * Issue for a standard-VAT invoice with a trade-in (AUT-4507), or null. Margin documents are checked
 * by `marginDocumentIssue`. RZL and BMD have no approved posting for the offset (ADR-0023).
 */
export function standardTradeInIssue(
  snapshot: { tax_mode: InvoiceTaxMode; in_kind_offset?: unknown },
  rules: AccountingExportAllocationRules,
): AccountingExportRuleIssue | null {
  if (
    !snapshot.in_kind_offset ||
    snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME
  ) {
    return null;
  }
  if (!rules.marginScheme.switchable) {
    return {
      code: 'UNSUPPORTED_EXPORT_TAX_MODE',
      message: PROFILE_UNSUPPORTED_MESSAGE,
    };
  }
  return rules.marginScheme.tradeInAccount
    ? null
    : {
        code: 'TRADE_IN_ACCOUNT_MISSING',
        message: TRADE_IN_ACCOUNT_MISSING_MESSAGE,
      };
}

/**
 * AUT-3583: the trade-in part payment. It books the car onto the trade-in account against the debtor
 * of the vehicle line, so the postings sum to the amount due. The row is negative and untaxed;
 * `reverseNegativeLines` moves it to the opposite side. The VAT of the sale is not touched.
 */
export function buildTradeInOffsetRows(
  invoiceId: string,
  snapshot: { in_kind_offset?: { amount: string } },
  vehicleRow: AccountingExportBookingRow | undefined,
  tradeInAccount: string | undefined,
): AccountingExportBookingRow[] {
  const offset = snapshot.in_kind_offset;
  if (!offset || !vehicleRow) {
    return [];
  }
  if (tradeInAccount === undefined) {
    // The blockers reject such documents before rows are built.
    throw new Error('Trade-in rows require a trade-in account.');
  }
  return [
    {
      ...vehicleRow,
      lineId: `${invoiceId}:trade-in`,
      net: `-${offset.amount}`,
      tax: '0.00',
      taxRate: '0.00',
      gross: `-${offset.amount}`,
      revenueAccount: tradeInAccount,
      buKey: null,
    },
  ];
}
