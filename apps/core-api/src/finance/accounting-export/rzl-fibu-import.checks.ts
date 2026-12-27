import {
  STEUERCODE_KEY_BY_TAX_CASE,
  type RzlSteuercodes,
} from '../accounting-profile/accounting-profile.serializer-params.js';
import {
  isPlainBookingKind,
  type AccountingExportBlocker,
  type AccountingExportBookingRow,
  type AccountingExportCandidate,
} from './accounting-export.types.js';
import {
  RZL_ACCOUNT_PATTERN,
  RZL_STEUERCODE_KEY_BY_TAX_RATE,
  RZL_UID_PATTERN,
  RZL_UST_KEY_PATTERN,
} from './rzl-format.constants.js';

type RowIssue = Pick<AccountingExportBlocker, 'code' | 'message'>;

function accountIssue(row: AccountingExportBookingRow): RowIssue | null {
  const valid = [row.debtorAccount, row.revenueAccount].every((account) =>
    RZL_ACCOUNT_PATTERN.test(account),
  );
  return valid
    ? null
    : {
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message:
          'The RZL file needs two accounts of 1 to 9 digits per booking. Check the accounts in the export profile.',
      };
}

function taxKeyIssue(
  row: AccountingExportBookingRow,
  steuercodes: RzlSteuercodes,
): RowIssue | null {
  if (isPlainBookingKind(row.documentKind)) return null;
  const name = row.taxCase
    ? STEUERCODE_KEY_BY_TAX_CASE[row.taxCase]
    : RZL_STEUERCODE_KEY_BY_TAX_RATE.get(Number(row.taxRate).toFixed(2));
  const key =
    row.roundingSteuercode ?? (name ? steuercodes[name] : null) ?? null;
  return !key || RZL_UST_KEY_PATTERN.test(key)
    ? null
    : {
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message: `The RZL Steuercode ${key} is longer than the 2 digits of the RZL file.`,
      };
}

/** RZL requires the buyer's VAT ID where the buyer owes the tax or buys within the EU. */
function vatIdIssue(row: AccountingExportBookingRow): RowIssue | null {
  const required =
    row.taxCase === 'IC_SUPPLY' || row.taxCase === 'REVERSE_CHARGE';
  return !required || RZL_UID_PATTERN.test(row.customerVatId ?? '')
    ? null
    : {
        code: 'UNSUPPORTED_EXPORT_TAX_MODE',
        message:
          "The RZL file needs the buyer's VAT ID and the document has none. Enter it by hand.",
      };
}

/** A bill with tax and an IG, reverse-charge or third-country code has no approved RZL posting. */
function purchaseIssue(row: AccountingExportBookingRow): RowIssue | null {
  return !row.taxCode || row.taxCode === 'DOMESTIC' || Number(row.taxRate) === 0
    ? null
    : {
        code: 'PURCHASE_RATED_LINE_NOT_EXPORTABLE',
        message:
          'IG, reverse-charge and third-country bills have no RZL posting. Enter the bill by hand.',
      };
}

function rowIssue(
  row: AccountingExportBookingRow,
  steuercodes: RzlSteuercodes,
): RowIssue | null {
  return (
    purchaseIssue(row) ??
    vatIdIssue(row) ??
    accountIssue(row) ??
    taxKeyIssue(row, steuercodes)
  );
}

/** Blocks documents the RZL file cannot carry, so the serializer never writes an invalid row. */
export function withRzlFileIssues(
  candidate: AccountingExportCandidate,
  steuercodes: RzlSteuercodes,
): AccountingExportCandidate {
  if (candidate.blockers.length > 0) return candidate;
  for (const row of candidate.rows) {
    const issue = rowIssue(row, steuercodes);
    if (issue) {
      return {
        ...candidate,
        blockers: [
          {
            ...issue,
            documentId: candidate.id,
            documentKind: candidate.kind,
            documentNumber: candidate.number,
          },
        ],
      };
    }
  }
  return candidate;
}
