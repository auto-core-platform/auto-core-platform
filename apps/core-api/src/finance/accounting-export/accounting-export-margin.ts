import { Prisma } from '@prisma/client';
import type {
  AccountingExportAllocationRules,
  AccountingExportRuleIssue,
} from './accounting-export-allocation-rules.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';

/**
 * Margin-scheme (Differenzbesteuerung) export, built best-effort under AUT-369
 * while accountant review is pending (ADR-0023 deferral log). A margin document
 * books its net sale to the mapped revenue account and its frozen margin VAT to
 * the entity's margin VAT account. A trade-in line (negative) is its own posting
 * against the debtor on the entity's trade-in account, so the postings sum to the
 * amount due (AUT-4361). The rows carry no BU key. That keeps the BU key
 * out of the file, but it does not stop DATEV from applying tax from an
 * automatic-tax account. The mapped revenue account must therefore not be an
 * automatic-tax account. ACP does not check the DATEV chart, so the accountant
 * verifies this assumption.
 */

export type MarginSchemeAvailability =
  'AVAILABLE' | 'NOT_ENABLED' | 'VAT_ACCOUNT_MISSING';

export function marginSchemeAvailability(
  rules: AccountingExportAllocationRules,
): MarginSchemeAvailability {
  if (!rules.marginScheme.enabled) {
    return 'NOT_ENABLED';
  }
  if (!rules.marginScheme.vatAccount) {
    return 'VAT_ACCOUNT_MISSING';
  }
  return 'AVAILABLE';
}

const MARGIN_TAX_PATTERN = /^\d+\.\d{2}$/;

function readMarginTax(margin: unknown): string | null {
  if (!margin || typeof margin !== 'object') {
    return null;
  }
  const marginTax = (margin as { margin_tax?: unknown }).margin_tax;
  return typeof marginTax === 'string' && MARGIN_TAX_PATTERN.test(marginTax)
    ? marginTax
    : null;
}

const MARGIN_SWITCH_HINT = 'Switch on the margin scheme in the export profile.';
const MARGIN_SWITCH_OFF = `The margin scheme is not switched on. ${MARGIN_SWITCH_HINT}`;

/** A margin document on a profile that can book it once switched on is fixable; otherwise the profile cannot carry it. */
function marginNotEnabledIssue(
  switchable: boolean | undefined,
  unsupportedMessage: string,
  fixableMessage: string = MARGIN_SWITCH_OFF,
): AccountingExportRuleIssue {
  return switchable
    ? { code: 'ACCOUNTING_MAPPING_INCOMPLETE', message: fixableMessage }
    : { code: 'UNSUPPORTED_EXPORT_TAX_MODE', message: unsupportedMessage };
}

const MARGIN_ALLOCATION_NOT_EXPORTABLE =
  'Margin-scheme allocations cannot be exported with the active profile.';
const MARGIN_LINE_ALLOCATION_MISSING =
  'Margin-scheme document line has no margin accounting allocation.';
const MARGIN_MANUAL_BU_NOT_SUPPORTED =
  'Manual BU keys are not used for margin-scheme documents.';

type MarginLines = { vehicleGross: string; hasTradeIn: boolean };

/**
 * A margin document is one vehicle line, optionally with one negative trade-in
 * line. Any other shape returns null, because the margin VAT is frozen per document.
 */
function readMarginLines(lineGrosses: string[]): MarginLines | null {
  if (lineGrosses.length === 1) {
    return { vehicleGross: lineGrosses[0], hasTradeIn: false };
  }
  const vehicle = lineGrosses.filter((gross) => !gross.startsWith('-'));
  return lineGrosses.length === 2 && vehicle.length === 1
    ? { vehicleGross: vehicle[0], hasTradeIn: true }
    : null;
}

export const TRADE_IN_ACCOUNT_MISSING_MESSAGE =
  'The trade-in account (marginScheme.tradeInAccount) is not configured for this export profile.';

/**
 * Document-level issue for a margin-scheme document, or null when it can be
 * booked or is not a margin document. Only one vehicle line qualifies, with or
 * without a trade-in line. `notSupportedMessage` keeps the invoice
 * or credit wording of the blanket block.
 */
export function marginDocumentIssue(input: {
  isMarginDocument: boolean;
  availability: MarginSchemeAvailability;
  switchable?: boolean;
  notSupportedMessage: string;
  margin: unknown;
  lineGrosses: string[];
  tradeInAccount?: string;
}): AccountingExportRuleIssue | null {
  if (!input.isMarginDocument) {
    return null;
  }
  if (input.availability === 'NOT_ENABLED') {
    return marginNotEnabledIssue(
      input.switchable,
      input.notSupportedMessage,
      `${input.notSupportedMessage} ${MARGIN_SWITCH_HINT}`,
    );
  }
  if (input.availability === 'VAT_ACCOUNT_MISSING') {
    return {
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message:
        'The margin VAT account is not configured for this export profile.',
    };
  }
  const lines = readMarginLines(input.lineGrosses);
  if (lines === null) {
    return {
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: 'Margin-scheme export supports one vehicle line per document.',
    };
  }
  const marginTax = readMarginTax(input.margin);
  if (marginTax === null) {
    return {
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message:
        'Margin-scheme VAT facts are missing from the document snapshot.',
    };
  }
  if (new Prisma.Decimal(marginTax).greaterThan(lines.vehicleGross)) {
    return {
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message:
        'Margin-scheme VAT facts are inconsistent with the document total.',
    };
  }
  if (lines.hasTradeIn && !input.tradeInAccount) {
    return {
      code: 'TRADE_IN_ACCOUNT_MISSING',
      message: TRADE_IN_ACCOUNT_MISSING_MESSAGE,
    };
  }
  return null;
}

export function isDownPaymentLine(
  snapshot: { down_payments?: { line_id: string }[] },
  lineId: string | undefined,
): boolean {
  return !!snapshot.down_payments?.some((line) => line.line_id === lineId);
}

export type CreditedInvoice = {
  original_invoice?: { snapshot?: unknown } | null;
};

/** AUT-3338: a credit of a final invoice names the lines it takes back; some are down payment deductions. */
export function isCreditedDownPaymentLine(
  creditNote: CreditedInvoice,
  /** A line of the stored credit note snapshot; its `id` is the id of the invoice line (AUT-4882). */
  line: { id: string },
): boolean {
  const original = creditNote.original_invoice?.snapshot as {
    down_payments?: { line_id: string }[];
  } | null;
  return isDownPaymentLine(original ?? {}, line.id);
}

/**
 * AUT-3583: the amounts a margin invoice books. A trade-in taken as part payment is frozen beside the
 * lines and books like a negative line, so the postings still sum to the amount due.
 */
export function invoiceLineGrosses(snapshot: {
  items: { id?: string; gross: string }[];
  in_kind_offset?: { amount: string };
  down_payments?: { line_id: string }[];
}): string[] {
  const offset = snapshot.in_kind_offset;
  return [
    // AUT-3338: deducted down payments book on their own and carry no VAT of this document.
    ...snapshot.items
      .filter((line) => !isDownPaymentLine(snapshot, line.id))
      .map((line) => line.gross),
    ...(offset ? [`-${offset.amount}`] : []),
  ];
}

/**
 * Line-level issue for one frozen allocation. A margin allocation is blocked
 * unless its document is a margin document on an enabled profile, and a margin
 * document line must carry a margin allocation. A margin allocation with a
 * manual BU key is blocked, because the margin rows carry no BU key.
 */
export function marginLineIssue(input: {
  isMarginDocument: boolean;
  availability: MarginSchemeAvailability;
  switchable?: boolean;
  allocationTaxMode: string;
  allocationTaxTreatment: string;
}): AccountingExportRuleIssue | null {
  if (input.allocationTaxMode === 'MARGIN_SCHEME') {
    if (input.isMarginDocument && input.availability === 'NOT_ENABLED') {
      return marginNotEnabledIssue(
        input.switchable,
        MARGIN_ALLOCATION_NOT_EXPORTABLE,
        MARGIN_ALLOCATION_NOT_EXPORTABLE,
      );
    }
    if (!input.isMarginDocument) {
      return marginNotEnabledIssue(
        input.switchable,
        MARGIN_ALLOCATION_NOT_EXPORTABLE,
        MARGIN_ALLOCATION_NOT_EXPORTABLE,
      );
    }
    return input.allocationTaxTreatment === 'manual_bu'
      ? {
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          message: MARGIN_MANUAL_BU_NOT_SUPPORTED,
        }
      : null;
  }
  return input.isMarginDocument && input.availability === 'AVAILABLE'
    ? {
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message: MARGIN_LINE_ALLOCATION_MISSING,
      }
    : null;
}

type MarginRowBase = Pick<
  AccountingExportBookingRow,
  | 'documentId'
  | 'documentKind'
  | 'documentNumber'
  | 'documentDate'
  | 'lineId'
  | 'bookingText'
  | 'originalInvoiceNumber'
>;

/**
 * Two booking rows for the vehicle line: the net sale on the revenue account and
 * the frozen margin VAT on the margin VAT account. A negative line is the
 * trade-in: one row with its full value on the trade-in account, returned with a
 * negative amount for `reverseNegativeLines` to move to the opposite side. No
 * margin row carries a BU key.
 * The revenue account must not be an automatic-tax account (see the module note
 * above).
 */
export function buildMarginBookingRows(input: {
  base: MarginRowBase;
  polarity: 'S' | 'H';
  gross: string;
  margin: unknown;
  revenueAccount: string;
  debtorAccount: string;
  vatAccount: string | null;
  tradeInAccount?: string;
}): AccountingExportBookingRow[] {
  const marginTax = readMarginTax(input.margin);
  if (marginTax === null || input.vatAccount === null) {
    // The blockers reject these documents before any rows are built. Reaching
    // this point is a bug, and an empty result would export the document with
    // no amounts, so fail loudly instead.
    throw new Error(
      'Margin booking rows require validated margin facts and a margin VAT account.',
    );
  }

  const net = new Prisma.Decimal(input.gross).minus(marginTax).toFixed(2);
  const rowFor = (
    fields: Pick<
      AccountingExportBookingRow,
      'net' | 'tax' | 'gross' | 'revenueAccount'
    >,
  ): AccountingExportBookingRow => ({
    ...input.base,
    polarity: input.polarity,
    debtorAccount: input.debtorAccount,
    taxRate: '0.00',
    buKey: null,
    ...fields,
  });

  if (input.gross.startsWith('-')) {
    if (input.tradeInAccount === undefined) {
      throw new Error('Margin trade-in rows require a trade-in account.');
    }
    return [
      rowFor({
        net: input.gross,
        tax: '0.00',
        gross: input.gross,
        revenueAccount: input.tradeInAccount,
      }),
    ];
  }

  const rows: AccountingExportBookingRow[] = [];
  if (net !== '0.00') {
    rows.push(
      rowFor({
        net,
        tax: '0.00',
        gross: net,
        revenueAccount: input.revenueAccount,
      }),
    );
  }
  if (marginTax !== '0.00') {
    rows.push(
      rowFor({
        net: '0.00',
        tax: marginTax,
        gross: marginTax,
        revenueAccount: input.vatAccount,
      }),
    );
  }
  return rows;
}
