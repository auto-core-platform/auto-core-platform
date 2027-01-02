import {
  loadDownPaymentBookings,
  loadDownPaymentInvoices,
  type CreditShare,
  type DownPaymentBookings,
  rowsForReceipt,
} from './accounting-export-down-payments.js';
import { orderItemsBySnapshot } from '../../sales/helpers/invoice-item-snapshot-order.js';
import { INVOICE_ITEM_LINE_ORDER } from '../../sales/helpers/document-line-order.js';
import {
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  TransactionType,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { isIssuedInvoiceSnapshot } from '../../invoices/invoice-snapshot-v3.js';
import {
  DATEV_ALLOCATION_RULES,
  type AccountingExportAllocationRules,
  type AccountingExportRuleIssue,
} from './accounting-export-allocation-rules.js';
import {
  buildCreditRows,
  buildInvoiceRows,
  buildStockAdjustmentRows,
  isCreditNoteSnapshotV2,
  parseAllocation,
  novaIssue,
  passThroughIssue,
} from './accounting-export-booking-rows.js';
import {
  isNovaAllocation,
  isPassThroughAllocation,
} from '../accounting-profile/pass-through-allocation.js';
import type { ResolvedAccountingAllocation } from '../accounting-profile/accounting-profile.types.js';
import { readSnapshotDocumentFacts as documentFacts } from './accounting-export-document-facts.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import {
  deliveredIds,
  loadDeliveredKeys,
  markDelivered,
  toCounterBooking,
} from './accounting-export-delivery.js';
import {
  counterBooking,
  mirrorDeliveredRows,
  type CounterCandidate,
} from './accounting-export-mirror.js';
import {
  isCreditedDownPaymentLine,
  invoiceLineGrosses,
  marginDocumentIssue,
  marginLineIssue,
  marginSchemeAvailability,
} from './accounting-export-margin.js';
import { standardTradeInIssue } from './accounting-export-trade-in.js';
import { buildExportDocumentDateFilter } from './accounting-export-period.js';
import {
  ledgerPostedIn,
  ledgerPostingDay,
} from '../../inventory/ledger-posting-day.js';
import {
  loadCancelledPurchaseInvoiceCounters,
  loadPurchaseInvoiceCandidates,
} from './accounting-export-purchase-invoices.js';
import { loadVehicleCostCandidates } from './accounting-export-vehicle-costs.js';
import { loadVehiclePurchaseCandidates } from './accounting-export-vehicle-purchases.js';
import { loadCustomerPaymentCandidates } from './accounting-export-customer-payments.js';
import { loadVendorCreditNoteCandidates } from './accounting-export-vendor-credit-notes.js';
import { withWritableSupplierNumber } from './accounting-export-supplier-numbers.js';
import { withSupplyPeriod } from './accounting-export-supply-period.js';
import {
  badDebtAccountIssues,
  isBadDebtReason,
  mirrorBadDebtRows,
  takenBackEntry,
} from './accounting-export-bad-debt.js';
import {
  buildWriteOffRows,
  loadWriteOffExportEntries,
  type WriteOffExportEntry,
} from './accounting-export-write-offs.js';
import {
  REVERSAL_SUFFIX,
  signedWriteOffAmount,
} from './accounting-export-write-off-ids.js';
import type {
  AccountingExportBlocker,
  AccountingExportBookingRow,
  AccountingExportCandidate,
  AccountingExportDocumentKind,
  AccountingExportManifestDocument,
  AccountingExportTotalsBucket,
} from './accounting-export.types.js';

const ELIGIBLE_INVOICE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.FINALIZED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PAID,
];

/**
 * Blocks a document whose booking-row text the profile's file cannot carry, so
 * the serializer guards never throw during generate (AUT-2226).
 */
function rowTextIssue(
  rows: AccountingExportBookingRow[],
  rules: AccountingExportAllocationRules,
): AccountingExportRuleIssue | null {
  for (const row of rows) {
    const fields = [
      ['Document number', row.documentNumber],
      ['Booking text', row.bookingText],
      ['Original invoice number', row.originalInvoiceNumber],
      ['BU key', row.buKey ?? undefined],
    ] as const;
    for (const [label, value] of fields) {
      if (value !== undefined && !rules.textRule(value)) {
        return {
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          message: `${label} of ${row.documentNumber} cannot be written to the export file.`,
        };
      }
    }
  }
  return null;
}

type CountRow = { posting_date: Date | null; reference_id: string | null };

/** The stocktake whose date the booking text names; rows from before AUT-4893 have no posting date and keep their text. */
function countNumberOf(
  tx: CountRow & { reason: string | null; reversal_of?: CountRow | null },
): string | null {
  const booked = tx.reversal_of ?? tx;
  return tx.reason === 'INVENTORY_COUNT' && booked.posting_date
    ? booked.reference_id
    : null;
}

async function loadCountDates(
  prisma: PrismaService,
  tenantId: string,
  rows: readonly Parameters<typeof countNumberOf>[0][],
): Promise<Map<string, Date>> {
  const numbers = [...new Set(rows.flatMap((row) => countNumberOf(row) ?? []))];
  if (numbers.length === 0) return new Map();
  const counts = await prisma.inventoryCount.findMany({
    where: { tenant_id: tenantId, count_number: { in: numbers } },
    select: { count_number: true, effective_date: true },
  });
  return new Map(
    counts.map((count) => [count.count_number, count.effective_date]),
  );
}

/** Both accounts of a stock adjustment are needed; the message is German and names no ids (AUT-2596). */
function stockAdjustmentAccountBlockers(
  rules: AccountingExportAllocationRules,
  id: string,
  number: string,
): AccountingExportBlocker[] {
  const missing = [
    rules.stockAdjustmentStockAccount ? null : 'Bestandskonto',
    rules.stockAdjustmentAccount ? null : 'Gegenkonto Bestandsveränderung',
  ].filter((label): label is string => label !== null);
  if (missing.length === 0) {
    return [];
  }
  return [
    {
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: `Bestandsbuchung ohne Konto: ${missing.join(' und ')} in den Buchhaltungseinstellungen eintragen.`,
      documentId: id,
      documentKind: 'STOCK_ADJUSTMENT',
      documentNumber: number,
    },
  ];
}

const WRITABLE_AMOUNT = /^\d+\.\d{2}$/;

/** An amount the file cannot carry is a blocker with the document number, never a 500 at generate (AUT-2942). */
function rowAmountIssue(
  rows: AccountingExportBookingRow[],
  rules: AccountingExportAllocationRules,
): AccountingExportRuleIssue | null {
  for (const row of rows) {
    if (
      ![row.net, row.tax, row.gross].every((value) =>
        WRITABLE_AMOUNT.test(value),
      )
    ) {
      return {
        code: 'EXPORT_AMOUNT_UNWRITABLE',
        message: `A line amount of ${row.documentNumber} cannot be written to the export file.`,
      };
    }
    if (row.lineReversed && rules.blocksReversedLines) {
      return {
        code: 'EXPORT_AMOUNT_UNWRITABLE',
        message: `A negative line of ${row.documentNumber} cannot be written to the export file of this profile.`,
      };
    }
  }
  return null;
}

function withRowAmountBlocker(
  candidate: AccountingExportCandidate,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  if (candidate.blockers.length > 0) {
    return candidate;
  }
  const issue = rowAmountIssue(candidate.rows, rules);
  if (!issue) {
    return candidate;
  }
  return {
    ...candidate,
    rows: [],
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

function withRowTextBlocker<
  T extends {
    id: string;
    kind: AccountingExportDocumentKind;
    number: string | null;
    rows: AccountingExportBookingRow[];
    blockers: AccountingExportBlocker[];
  },
>(candidate: T, rules: AccountingExportAllocationRules): T {
  if (candidate.blockers.length > 0) {
    return candidate;
  }
  const issue = rowTextIssue(candidate.rows, rules);
  if (!issue) {
    return candidate;
  }
  return {
    ...candidate,
    rows: [],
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

/** Money paid for the customer has no tax code; it needs its own account (AUT-4550). */
function lineRateIssues(
  allocation: ResolvedAccountingAllocation,
  rules: AccountingExportAllocationRules,
): AccountingExportRuleIssue[] {
  const issues = isPassThroughAllocation(allocation)
    ? [passThroughIssue(rules)]
    : isNovaAllocation(allocation)
      ? [novaIssue(rules)]
      : [
          rules.taxRateIssue(allocation.taxRate, allocation.sourceCategoryKey),
          rules.allocationIssue?.(allocation) ?? null,
        ];
  return issues.filter((issue) => issue !== null);
}

export function collectBlockersForInvoice(
  invoice: {
    id: string;
    status: InvoiceStatus;
    invoice_number: string | null;
    site_id: string | null;
    legal_entity_id: string | null;
    tax_mode: InvoiceTaxMode;
    snapshot: unknown;
    items: {
      id: string;
      accounting_snapshot: unknown;
      description?: string;
    }[];
  },
  rules: AccountingExportAllocationRules,
): AccountingExportBlocker[] {
  const blockers: AccountingExportBlocker[] = [];

  if (invoice.status === InvoiceStatus.CANCELLED) {
    blockers.push({
      code: 'CANCELLED_DOCUMENT',
      message: 'Cancelled invoices cannot be exported.',
      documentId: invoice.id,
      documentKind: 'INVOICE',
      documentNumber: invoice.invoice_number,
    });
    return blockers;
  }

  if (!ELIGIBLE_INVOICE_STATUSES.includes(invoice.status)) {
    return blockers;
  }

  if (!invoice.site_id || !invoice.legal_entity_id || !invoice.invoice_number) {
    blockers.push({
      code: 'MISSING_OWNERSHIP_EVIDENCE',
      message: 'Invoice ownership or numbering evidence is incomplete.',
      documentId: invoice.id,
      documentKind: 'INVOICE',
      documentNumber: invoice.invoice_number,
    });
  }

  if (!isIssuedInvoiceSnapshot(invoice.snapshot)) {
    blockers.push({
      code: 'LEGACY_DOCUMENT_UNSUPPORTED',
      message: 'Invoice requires a version-2 snapshot.',
      documentId: invoice.id,
      documentKind: 'INVOICE',
      documentNumber: invoice.invoice_number,
    });
    return blockers;
  }

  const snapshot = invoice.snapshot;
  const isMarginDocument = snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME;
  const marginAvailability = marginSchemeAvailability(rules);
  const marginIssue =
    marginDocumentIssue({
      isMarginDocument,
      availability: marginAvailability,
      switchable: rules.marginScheme.switchable,
      notSupportedMessage:
        'Margin-scheme invoices are not supported by the active export profile.',
      margin: snapshot.margin,
      lineGrosses: invoiceLineGrosses(snapshot),
      tradeInAccount: rules.marginScheme.tradeInAccount,
    }) ?? standardTradeInIssue(snapshot, rules);
  if (marginIssue) {
    blockers.push({
      ...marginIssue,
      documentId: invoice.id,
      documentKind: 'INVOICE',
      documentNumber: invoice.invoice_number,
    });
  }

  for (const [index, item] of invoice.items.entries()) {
    const allocation =
      parseAllocation(item.accounting_snapshot) ??
      parseAllocation(
        snapshot.items.find((line) => line.id === item.id)
          ?.accounting_allocation,
      );
    if (!allocation) {
      blockers.push({
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message: 'Invoice line is missing frozen accounting allocation.',
        documentId: invoice.id,
        documentKind: 'INVOICE',
        documentNumber: invoice.invoice_number,
        line: {
          itemId: item.id,
          lineNumber: index + 1,
          description: item.description ?? '',
        },
      });
      continue;
    }
    if (allocation.countryIso !== rules.countryIso) {
      blockers.push({
        code: 'UNSUPPORTED_EXPORT_COUNTRY',
        message: rules.unsupportedCountryMessage,
        documentId: invoice.id,
        documentKind: 'INVOICE',
        documentNumber: invoice.invoice_number,
      });
    }
    const marginLine = marginLineIssue({
      isMarginDocument,
      availability: marginAvailability,
      switchable: rules.marginScheme.switchable,
      allocationTaxMode: allocation.taxMode,
      allocationTaxTreatment: allocation.taxTreatment,
    });
    if (marginLine) {
      blockers.push({
        ...marginLine,
        documentId: invoice.id,
        documentKind: 'INVOICE',
        documentNumber: invoice.invoice_number,
      });
    }
    if (allocation.taxTreatment === 'manual_bu' && !rules.allowManualBu) {
      blockers.push({
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message:
          'Manual BU keys are not used by the RZL profile. Use automatic tax treatment.',
        documentId: invoice.id,
        documentKind: 'INVOICE',
        documentNumber: invoice.invoice_number,
      });
    }
    const lineGross = snapshot.items.find((line) => line.id === item.id)?.gross;
    if (lineGross !== '0.00') {
      for (const issue of lineRateIssues(allocation, rules)) {
        blockers.push({
          ...issue,
          documentId: invoice.id,
          documentKind: 'INVOICE',
          documentNumber: invoice.invoice_number,
        });
      }
    }
  }

  return blockers;
}

export function collectBlockersForCreditNote(
  creditNote: {
    id: string;
    credit_number: string | null;
    snapshot: unknown;
    original_invoice?: { snapshot?: unknown } | null;
  },
  rules: AccountingExportAllocationRules,
): AccountingExportBlocker[] {
  const blockers: AccountingExportBlocker[] = [];

  if (!isCreditNoteSnapshotV2(creditNote.snapshot)) {
    blockers.push({
      code: 'LEGACY_DOCUMENT_UNSUPPORTED',
      message: 'Credit note requires a version-2 snapshot.',
      documentId: creditNote.id,
      documentKind: 'CREDIT_NOTE',
      documentNumber: creditNote.credit_number,
    });
    return blockers;
  }

  const snapshot = creditNote.snapshot;
  const isMarginDocument = snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME;
  const marginAvailability = marginSchemeAvailability(rules);
  const marginIssue = marginDocumentIssue({
    isMarginDocument,
    availability: marginAvailability,
    switchable: rules.marginScheme.switchable,
    notSupportedMessage:
      'Margin-scheme credits are not supported by the active export profile.',
    margin: snapshot.margin,
    lineGrosses: snapshot.items
      .filter((line) => !isCreditedDownPaymentLine(creditNote, line))
      .map((line) => line.gross),
    tradeInAccount: rules.marginScheme.tradeInAccount,
  });
  if (marginIssue) {
    blockers.push({
      ...marginIssue,
      documentId: creditNote.id,
      documentKind: 'CREDIT_NOTE',
      documentNumber: creditNote.credit_number,
    });
  }

  for (const item of snapshot.items) {
    const allocation = parseAllocation(item.accounting_allocation);
    if (!allocation) {
      blockers.push({
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message: 'Credit note line is missing frozen accounting allocation.',
        documentId: creditNote.id,
        documentKind: 'CREDIT_NOTE',
        documentNumber: creditNote.credit_number,
      });
      continue;
    }
    if (allocation.countryIso !== rules.countryIso) {
      blockers.push({
        code: 'UNSUPPORTED_EXPORT_COUNTRY',
        message: rules.unsupportedCountryMessage,
        documentId: creditNote.id,
        documentKind: 'CREDIT_NOTE',
        documentNumber: creditNote.credit_number,
      });
    }
    const marginLine = marginLineIssue({
      isMarginDocument,
      availability: marginAvailability,
      switchable: rules.marginScheme.switchable,
      allocationTaxMode: allocation.taxMode,
      allocationTaxTreatment: allocation.taxTreatment,
    });
    if (marginLine) {
      blockers.push({
        ...marginLine,
        documentId: creditNote.id,
        documentKind: 'CREDIT_NOTE',
        documentNumber: creditNote.credit_number,
      });
    }
    if (allocation.taxTreatment === 'manual_bu' && !rules.allowManualBu) {
      blockers.push({
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message:
          'Manual BU keys are not used by the RZL profile. Use automatic tax treatment.',
        documentId: creditNote.id,
        documentKind: 'CREDIT_NOTE',
        documentNumber: creditNote.credit_number,
      });
    }
    if (item.gross !== '0.00') {
      for (const issue of lineRateIssues(allocation, rules)) {
        blockers.push({
          ...issue,
          documentId: creditNote.id,
          documentKind: 'CREDIT_NOTE',
          documentNumber: creditNote.credit_number,
        });
      }
    }
  }

  return blockers;
}

/** The gross a down payment invoice asked for, as its frozen snapshot states it. */
function invoiceGross(invoice: { snapshot: unknown }): Prisma.Decimal {
  return new Prisma.Decimal(
    (invoice.snapshot as { total_gross: string }).total_gross,
  );
}

function addSignedMoney(
  existing: string,
  amount: string,
  negate: boolean,
): string {
  const value = new Prisma.Decimal(amount);
  const signed = negate ? value.neg() : value;
  return new Prisma.Decimal(existing).plus(signed).toFixed(2);
}

function ownershipBlockerForDocument(
  document: {
    id: string;
    number: string | null;
    siteId: string | null;
    kind: AccountingExportDocumentKind;
  },
  authorizedSiteIds: Set<string>,
): AccountingExportBlocker {
  const canDisclose =
    document.siteId !== null && authorizedSiteIds.has(document.siteId);

  if (canDisclose) {
    return {
      code: 'MISSING_OWNERSHIP_EVIDENCE',
      message: 'Document ownership or numbering evidence is incomplete.',
      documentId: document.id,
      documentKind: document.kind,
      documentNumber: document.number,
    };
  }

  return {
    code: 'MISSING_OWNERSHIP_EVIDENCE',
    message:
      'A document in the selected period has incomplete ownership evidence.',
  };
}

export async function loadTenantOwnershipBlockers(
  prisma: PrismaService,
  tenantId: string,
  dateFrom: Date,
  dateTo: Date,
  authorizedSiteIds: Set<string>,
): Promise<AccountingExportBlocker[]> {
  const dateFilter = buildExportDocumentDateFilter(dateFrom, dateTo);
  const ownershipStatuses = [
    ...ELIGIBLE_INVOICE_STATUSES,
    InvoiceStatus.CANCELLED,
  ];

  const invoices = await prisma.invoice.findMany({
    where: {
      tenant_id: tenantId,
      date: dateFilter,
      status: { in: ownershipStatuses },
      OR: [{ legal_entity_id: null }, { site_id: null }],
    },
    select: {
      id: true,
      invoice_number: true,
      site_id: true,
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });

  return invoices.map((invoice) =>
    ownershipBlockerForDocument(
      {
        id: invoice.id,
        number: invoice.invoice_number,
        siteId: invoice.site_id,
        kind: 'INVOICE',
      },
      authorizedSiteIds,
    ),
  );
}

function blockRoundedCandidate(
  candidate: AccountingExportCandidate,
  code: AccountingExportBlocker['code'],
  message: string,
): AccountingExportCandidate {
  return {
    ...candidate,
    rows: [],
    blockers: [
      {
        code,
        message,
        documentId: candidate.id,
        documentKind: candidate.kind,
        documentNumber: candidate.number,
      },
    ],
  };
}

const REVERSE_BOOKING_POLARITY = { S: 'H', H: 'S' } as const;

function readRoundingFacts(snapshot: unknown) {
  if (
    !snapshot ||
    typeof snapshot !== 'object' ||
    !('rounding_amount' in snapshot)
  ) {
    return null;
  }
  const amount = snapshot.rounding_amount;
  if (amount == null || amount === '0.00') return null;
  return {
    amount,
    payable: 'total_gross' in snapshot ? snapshot.total_gross : undefined,
  };
}

function roundingPostingSetup(
  rules: AccountingExportAllocationRules,
): { account: string; steuercode?: string } | AccountingExportRuleIssue {
  const { roundingAccount, roundingSteuercode, countryIso } = rules;
  if (!roundingAccount || (countryIso === 'AT' && !roundingSteuercode)) {
    return {
      code: 'ROUNDING_ACCOUNT_MISSING',
      message: 'The export profile is missing a non-VAT rounding mapping.',
    };
  }
  return { account: roundingAccount, steuercode: roundingSteuercode };
}

function findRoundingDebtorRow(
  rows: AccountingExportBookingRow[],
  roundingAccount: string,
  rounding: Prisma.Decimal,
  payable: unknown,
): AccountingExportBookingRow | undefined {
  const base = rows.find((row) => !row.lineReversed);
  const gross = rows.reduce(
    (sum, row) => (row.lineReversed ? sum.sub(row.gross) : sum.add(row.gross)),
    rounding,
  );
  if (
    !base ||
    gross.toFixed(2) !== payable ||
    base.debtorAccount === roundingAccount ||
    rows.some((row) => row.debtorAccount !== base.debtorAccount)
  ) {
    return undefined;
  }
  return base;
}

function buildRoundingPosting(
  base: AccountingExportBookingRow,
  rounding: Prisma.Decimal,
  account: string,
  steuercode: string | undefined,
): AccountingExportBookingRow {
  return {
    ...base,
    ...(rounding.isNegative()
      ? {
          polarity: REVERSE_BOOKING_POLARITY[base.polarity],
          lineReversed: true,
        }
      : {}),
    net: '0.00',
    tax: '0.00',
    taxRate: '0.00',
    gross: rounding.abs().toFixed(2),
    revenueAccount: account,
    buKey: null,
    ...(steuercode ? { roundingSteuercode: steuercode } : {}),
  };
}

function withDocumentRounding(
  candidate: AccountingExportCandidate,
  snapshot: unknown,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const facts = readRoundingFacts(snapshot);
  if (candidate.blockers.length || !facts) {
    return candidate;
  }
  const { amount, payable } = facts;
  if (typeof amount !== 'string' || !/^-?\d+\.\d{2}$/.test(amount)) {
    return blockRoundedCandidate(
      candidate,
      'ACCOUNTING_MAPPING_INCOMPLETE',
      'The document has an invalid rounding amount.',
    );
  }
  const rounding = new Prisma.Decimal(amount);
  const setup = roundingPostingSetup(rules);
  if ('code' in setup) {
    return blockRoundedCandidate(candidate, setup.code, setup.message);
  }
  const base = findRoundingDebtorRow(
    candidate.rows,
    setup.account,
    rounding,
    payable,
  );
  if (!base) {
    return blockRoundedCandidate(
      candidate,
      'ACCOUNTING_MAPPING_INCOMPLETE',
      'The rounding posting requires a separate account and booking rows that reconcile to the document total and debtor.',
    );
  }
  return {
    ...candidate,
    rows: [
      ...candidate.rows,
      buildRoundingPosting(base, rounding, setup.account, setup.steuercode),
    ],
  };
}

/** AUT-2915: checked and booked with the credit-note rules, listed as its own document kind. */
function buildWriteOffCandidate(
  entry: WriteOffExportEntry,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const blockers = [
    ...collectBlockersForCreditNote(
      {
        id: entry.id,
        credit_number: entry.invoiceNumber,
        snapshot: entry.snapshot,
      },
      rules,
    ),
    ...badDebtAccountIssues(entry, rules).map((issue) => ({
      ...issue,
      documentId: entry.id,
      documentNumber: entry.invoiceNumber,
    })),
  ].map((blocker) => ({ ...blocker, documentKind: 'WRITE_OFF' as const }));

  return withRowAmountBlocker(
    withRowTextBlocker(
      {
        id: entry.id,
        kind: 'WRITE_OFF' as const,
        number: entry.invoiceNumber,
        date: entry.date,
        siteId: entry.siteId,
        invoiceId: entry.invoiceId,
        snapshotHash: computeSnapshotHash({ ...entry.snapshot }),
        rows: blockers.length > 0 ? [] : buildWriteOffRows(entry, rules),
        blockers,
        partyName: documentFacts(entry.invoiceSnapshot, 1).partyName,
        grossTotal: signedWriteOffAmount(entry.amount, entry.isReversal),
      },
      rules,
    ),
    rules,
  );
}

/** AUT-4237: the counter booking of a bad debt takes the accounts of the file that holds the entry. */
function writeOffCandidate(
  entry: WriteOffExportEntry,
  rules: AccountingExportAllocationRules,
): CounterCandidate {
  const candidate = buildWriteOffCandidate(entry, rules);
  if (!entry.isReversal || !isBadDebtReason(entry.reason)) return candidate;
  return counterBooking(rules, {
    amountsFrom: 'file',
    original: (fileRules) =>
      buildWriteOffCandidate(takenBackEntry(entry), fileRules),
    reverse: (original) => ({
      ...candidate,
      rows: mirrorBadDebtRows(original.rows, entry),
    }),
  });
}

type ExportCreditNote = {
  id: string;
  credit_number: string | null;
  date: Date;
  site_id: string;
  snapshot: unknown;
  reversal_number: string | null;
  reversal_date: Date | null;
  reversal_snapshot: unknown;
  original_invoice_id: string;
  total_gross: Prisma.Decimal;
  original_invoice?: { snapshot?: unknown } | null;
};

const NOTHING_BOOKED: CreditShare = {
  taken: new Prisma.Decimal(0),
  restored: new Prisma.Decimal(0),
};

function buildCreditCandidate(
  creditNote: ExportCreditNote,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate {
  const blockers = collectBlockersForCreditNote(creditNote, rules);
  const rows = blockers.length > 0 ? [] : buildCreditRows(creditNote, rules);

  const date = creditNote.date.toISOString().slice(0, 10);

  return withDocumentRounding(
    withRowAmountBlocker(
      withRowTextBlocker(
        {
          id: creditNote.id,
          kind: 'CREDIT_NOTE' as const,
          number: creditNote.credit_number,
          date,
          siteId: creditNote.site_id,
          snapshotHash: computeSnapshotHash(creditNote.snapshot),
          rows: withSupplyPeriod(rows, creditNote.snapshot, date),
          blockers,
          ...documentFacts(creditNote.snapshot, -1),
        },
        rules,
      ),
      rules,
    ),
    creditNote.snapshot,
    rules,
  );
}

/**
 * The credit notes dated in the period, and the "Storno der Gutschrift" documents (AUT-2954) dated in
 * it: a reversal books the credit note's frozen rows on the opposite side, in its own month.
 */
function buildCreditNoteCandidates(
  creditNotes: ExportCreditNote[],
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules,
  /** AUT-3338: by credit note of a down payment, the part that is booked. */
  downPaymentShares: Map<string, CreditShare> = new Map(),
): CounterCandidate[] {
  const { gte, lt } = buildExportDocumentDateFilter(dateFrom, dateTo);
  const inPeriod = (date: Date) => date >= gte && date < lt;
  return creditNotes.flatMap((creditNote) => {
    const share = downPaymentShares.get(creditNote.id);
    const booked = (
      amount: Prisma.Decimal | undefined,
      creditRules: AccountingExportAllocationRules,
    ) => {
      const full = buildCreditCandidate(creditNote, creditRules);
      return amount
        ? {
            ...full,
            grossTotal: amount.neg().toFixed(2),
            bookedGross: amount.neg().toFixed(2),
            rows: rowsForReceipt(full.rows, creditNote.total_gross, amount),
          }
        : full;
    };
    const { reversal_date: reversalDate } = creditNote;
    return [
      // A down payment credit that books nothing is left out of the file.
      ...(inPeriod(creditNote.date) && !share?.taken.isZero()
        ? [booked(share?.taken, rules)]
        : []),
      ...(reversalDate && inPeriod(reversalDate) && !share?.restored.isZero()
        ? [
            counterBooking(rules, {
              // What is open today can differ from what the credit note of a down payment took back.
              amountsFrom: share ? 'document' : 'file',
              original: (creditRules) => booked(share?.restored, creditRules),
              reverse: (credit) =>
                toReversalCandidate(
                  credit,
                  creditNote,
                  reversalDate,
                  share?.restored,
                ),
            }),
          ]
        : []),
    ];
  });
}

function toReversalCandidate(
  credit: AccountingExportCandidate,
  creditNote: ExportCreditNote,
  reversalDate: Date,
  restored?: Prisma.Decimal,
): AccountingExportCandidate {
  const id = `${creditNote.id}${REVERSAL_SUFFIX}`;
  const number = creditNote.reversal_number!;
  const date = reversalDate.toISOString().slice(0, 10);
  const kind = 'CREDIT_NOTE_REVERSAL' as const;
  return {
    ...credit,
    id,
    kind,
    number,
    date,
    snapshotHash: computeSnapshotHash(creditNote.reversal_snapshot),
    // The credit note counts negative, so its counter document shows the same amount positive.
    ...documentFacts(creditNote.snapshot, 1),
    ...(restored
      ? { grossTotal: restored.toFixed(2), bookedGross: restored.toFixed(2) }
      : {}),
    rows: credit.rows.map((row) => ({
      ...row,
      documentId: id,
      documentKind: kind,
      documentNumber: number,
      documentDate: date,
      // AUT-4535: the reversal is taxed in its own month, like its booking.
      ...(row.supplyDate ? { taxPeriodDate: date } : {}),
      polarity: REVERSE_BOOKING_POLARITY[row.polarity],
      bookingText:
        `Storno ${creditNote.credit_number} zu ${row.originalInvoiceNumber}`.slice(
          0,
          60,
        ),
    })),
    blockers: credit.blockers.map((blocker) => ({
      ...blocker,
      documentId: id,
      documentKind: kind,
      documentNumber: number,
    })),
  };
}

export async function loadAccountingExportCandidates(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules = DATEV_ALLOCATION_RULES,
  authorizedSiteIds?: Set<string>,
): Promise<AccountingExportCandidate[]> {
  const dateFilter = buildExportDocumentDateFilter(dateFrom, dateTo);
  // AUT-4672: delivered once; a cancellation after the delivery gets one counter booking.
  const delivered = await loadDeliveredKeys(prisma, tenantId, legalEntityId);
  const [
    invoices,
    creditNotes,
    stockAdjustments,
    purchaseCandidates,
    vendorCreditCandidates,
    writeOffs,
    vehicleCandidates,
    vehicleCostCandidates,
    paymentCandidates,
  ] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        date: dateFilter,
        status: {
          in: [...ELIGIBLE_INVOICE_STATUSES, InvoiceStatus.CANCELLED],
        },
        // AUT-3338: a down payment invoice is booked with its receipt, not with its date.
        down_payment: null,
      },
      include: { items: { orderBy: [...INVOICE_ITEM_LINE_ORDER] } },
      orderBy: [{ date: 'asc' }, { invoice_number: 'asc' }, { id: 'asc' }],
    }),
    prisma.creditNote.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        OR: [
          { status: { in: ['FINALIZED', 'REVERSED'] }, date: dateFilter },
          { status: 'REVERSED', reversal_date: dateFilter },
        ],
      },
      include: {
        items: true,
        original_invoice: {
          select: {
            snapshot: true,
            down_payment: { select: { id: true } },
          },
        },
      },
      orderBy: [{ date: 'asc' }, { credit_number: 'asc' }, { id: 'asc' }],
    }),
    prisma.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        site_id: authorizedSiteIds
          ? { in: [...authorizedSiteIds] }
          : { not: '' },
        type: TransactionType.ADJUSTMENT,
        cost_basis: { not: null },
        ...ledgerPostedIn(dateFrom, dateTo),
        location: {
          site: {
            legal_entity_id: legalEntityId,
          },
        },
      },
      include: {
        item: { select: { sku: true, name: true } },
        reversed_by: { select: { id: true } },
        reversal_of: { select: { posting_date: true, reference_id: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }, { id: 'asc' }],
    }),
    loadPurchaseInvoiceCandidates(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
      rules,
    ),
    loadVendorCreditNoteCandidates(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
      rules,
    ),
    loadWriteOffExportEntries(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
    ),
    loadVehiclePurchaseCandidates(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
      rules,
      delivered,
    ),
    loadVehicleCostCandidates(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
      rules,
    ),
    loadCustomerPaymentCandidates(
      prisma,
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
      rules,
    ),
  ]);

  const toCandidate = (
    invoice: Parameters<typeof collectBlockersForInvoice>[0] &
      Parameters<typeof buildInvoiceRows>[0],
    documentDate: string,
    /** A down payment is taxed when the money arrives, not on its supply date. */
    taxDay?: string,
    invoiceRules = rules,
  ): AccountingExportCandidate => {
    const blockers = collectBlockersForInvoice(invoice, invoiceRules);
    const rows =
      blockers.length > 0
        ? []
        : buildInvoiceRows(invoice, documentDate, invoiceRules);

    return withRowAmountBlocker(
      withRowTextBlocker(
        {
          id: invoice.id,
          kind: 'INVOICE' as const,
          number: invoice.invoice_number,
          date: documentDate,
          siteId: invoice.site_id ?? '',
          snapshotHash: computeSnapshotHash(invoice.snapshot),
          rows: withSupplyPeriod(rows, invoice.snapshot, taxDay),
          blockers,
          ...documentFacts(invoice.snapshot, 1),
        },
        invoiceRules,
      ),
      invoiceRules,
    );
  };

  /** AUT-3338: one entry per invoice and receipt day, so each month gets its own money. */
  const buildDownPaymentCandidates = async (
    receipts: DownPaymentBookings['receipts'],
  ): Promise<AccountingExportCandidate[]> => {
    const [from, to] = [dateFrom, dateTo].map((day) =>
      day.toISOString().slice(0, 10),
    );
    const inPeriod = receipts.filter(
      (receipt) => receipt.day >= from && receipt.day <= to,
    );
    const loaded = await loadDownPaymentInvoices(prisma, tenantId, [
      ...new Set(inPeriod.map((receipt) => receipt.invoiceId)),
    ]);
    const byId = new Map(loaded.map((invoice) => [invoice.id, invoice]));
    return inPeriod.flatMap(({ invoiceId, day, amount }) => {
      const invoice = byId.get(invoiceId);
      if (!invoice) return [];
      const full = withDocumentRounding(
        toCandidate(invoice, day, day),
        invoice.snapshot,
        rules,
      );
      return [
        {
          ...full,
          part: day,
          snapshotHash: computeSnapshotHash({
            invoice: full.snapshotHash,
            received: amount.toFixed(2),
          }),
          grossTotal: amount.toFixed(2),
          bookedGross: amount.toFixed(2),
          rows: rowsForReceipt(full.rows, invoiceGross(invoice), amount),
        },
      ];
    });
  };

  const bookings = await loadDownPaymentBookings(
    prisma,
    tenantId,
    legalEntityId,
  );
  const downPaymentCandidates = await buildDownPaymentCandidates(
    bookings.receipts,
  );

  const invoiceCandidates = invoices
    .map(orderItemsBySnapshot)
    .map((invoice) =>
      withDocumentRounding(
        toCandidate(invoice, invoice.date.toISOString().slice(0, 10)),
        invoice.snapshot,
        rules,
      ),
    );

  const deliveredInvoices = new Set(deliveredIds(delivered, 'INVOICE'));
  const invoiceCounters = invoices
    .filter(
      (invoice) =>
        invoice.status === InvoiceStatus.CANCELLED &&
        deliveredInvoices.has(invoice.id),
    )
    .map(orderItemsBySnapshot)
    .map((invoice) =>
      counterBooking(rules, {
        amountsFrom: 'file',
        original: (invoiceRules) =>
          withDocumentRounding(
            toCandidate(
              { ...invoice, status: InvoiceStatus.ISSUED },
              invoice.date.toISOString().slice(0, 10),
              undefined,
              invoiceRules,
            ),
            invoice.snapshot,
            invoiceRules,
          ),
        reverse: toCounterBooking,
      }),
    );
  const purchaseCounters = await loadCancelledPurchaseInvoiceCounters(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
    rules,
    deliveredIds(delivered, 'PURCHASE_INVOICE'),
  );

  const creditShares = new Map(
    creditNotes
      .filter((note) => note.original_invoice?.down_payment)
      .map((note) => [
        note.id,
        bookings.credits.get(note.id) ?? NOTHING_BOOKED,
      ]),
  );
  const creditCandidates = buildCreditNoteCandidates(
    creditNotes,
    dateFrom,
    dateTo,
    rules,
    creditShares,
  );

  const countDates = await loadCountDates(prisma, tenantId, stockAdjustments);
  const stockAdjustmentCandidates = stockAdjustments
    .filter((tx) => tx.cost_basis !== null)
    .map((tx) => {
      const documentDate = ledgerPostingDay(tx);
      const costBasis = tx.cost_basis!;
      const rows = buildStockAdjustmentRows(
        {
          id: tx.id,
          seq: tx.seq,
          site_id: tx.site_id,
          quantity: tx.quantity,
          cost_basis: costBasis,
          reason: tx.reason,
          note: tx.note,
          reversal_of_transaction_id: tx.reversal_of_transaction_id,
          reversed_by: tx.reversed_by,
          item: tx.item,
          createdAt: tx.createdAt,
          countDate: countDates.get(countNumberOf(tx) ?? ''),
        },
        documentDate,
        rules.stockAdjustmentAccount,
        rules.stockAdjustmentStockAccount,
      );

      const stockAccountBlockers = stockAdjustmentAccountBlockers(
        rules,
        tx.id,
        `BV-${tx.seq}`,
      );

      return withRowTextBlocker(
        {
          id: tx.id,
          kind: 'STOCK_ADJUSTMENT' as const,
          number: `BV-${tx.seq}`,
          date: documentDate,
          siteId: tx.site_id,
          inventoryItemId: tx.item_id,
          snapshotHash: computeSnapshotHash({
            id: tx.id,
            seq: tx.seq.toString(),
            quantity: tx.quantity.toString(),
            cost_basis: costBasis.toString(),
            reason: tx.reason,
            reversal_of_transaction_id: tx.reversal_of_transaction_id,
          }),
          rows: stockAccountBlockers.length > 0 ? [] : rows,
          blockers: stockAccountBlockers,
        },
        rules,
      );
    });

  const writeOffCandidates = writeOffs.map((entry) =>
    writeOffCandidate(entry, rules),
  );

  const asDelivered = (candidates: CounterCandidate[]) =>
    mirrorDeliveredRows(
      prisma,
      { tenantId, legalEntityId },
      candidates,
      rules,
      delivered,
    );
  const [customerDocuments, supplierDocuments] = await Promise.all([
    asDelivered([
      ...invoiceCounters,
      ...creditCandidates,
      ...writeOffCandidates,
    ]),
    asDelivered([
      ...vehicleCandidates,
      ...purchaseCandidates,
      ...purchaseCounters,
    ]),
  ]);

  const all = [
    ...invoiceCandidates,
    ...customerDocuments,
    ...downPaymentCandidates,
    ...[
      ...[
        ...supplierDocuments,
        ...vehicleCostCandidates,
        ...vendorCreditCandidates,
      ].map((candidate) => withWritableSupplierNumber(candidate, rules)),
      ...paymentCandidates,
    ].map((candidate) => withRowTextBlocker(candidate, rules)),
    ...stockAdjustmentCandidates,
  ];
  const checked = rules.candidateCheck
    ? all.map((candidate) => rules.candidateCheck!(candidate))
    : all;
  return markDelivered(checked, delivered).sort((left, right) => {
    if (left.date !== right.date) {
      return left.date < right.date ? -1 : 1;
    }
    if (left.kind !== right.kind) {
      return left.kind < right.kind ? -1 : 1;
    }
    if ((left.number ?? '') !== (right.number ?? '')) {
      return (left.number ?? '') < (right.number ?? '') ? -1 : 1;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
}

export function collectUniqueBlockers(
  candidates: AccountingExportCandidate[],
): AccountingExportBlocker[] {
  const seen = new Set<string>();
  const blockers: AccountingExportBlocker[] = [];

  for (const candidate of candidates) {
    for (const blocker of candidate.blockers) {
      const key = `${blocker.code}:${blocker.documentId ?? 'global'}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      blockers.push(blocker);
    }
  }

  return blockers;
}

export function flattenBookingRows(
  candidates: AccountingExportCandidate[],
): AccountingExportBookingRow[] {
  return candidates.flatMap((candidate) => candidate.rows);
}

export function buildManifestDocuments(
  candidates: AccountingExportCandidate[],
): AccountingExportManifestDocument[] {
  return candidates.map((candidate) => ({
    id: candidate.id,
    kind: candidate.kind,
    number: candidate.number,
    date: candidate.date,
    siteId: candidate.siteId,
    snapshotHash: candidate.snapshotHash,
    ...(candidate.part ? { part: candidate.part } : {}),
    ...(candidate.bookedGross ? { bookedGross: candidate.bookedGross } : {}),
    // A margin line books two rows, so its line id appears once in the manifest.
    lineIds: [...new Set(candidate.rows.map((row) => row.lineId))],
  }));
}

export function computeSignedTotals(
  rows: AccountingExportBookingRow[],
): AccountingExportTotalsBucket[] {
  const buckets = new Map<string, AccountingExportTotalsBucket>();

  for (const row of rows) {
    const bucketKey = `${row.revenueAccount}:${row.taxRate}`;
    const existing = buckets.get(bucketKey) ?? {
      account: row.revenueAccount,
      taxRate: row.taxRate,
      net: '0.00',
      tax: '0.00',
      gross: '0.00',
    };

    const negate = row.polarity === 'H';
    buckets.set(bucketKey, {
      ...existing,
      net: addSignedMoney(existing.net, row.net, negate),
      tax: addSignedMoney(existing.tax, row.tax, negate),
      gross: addSignedMoney(existing.gross, row.gross, negate),
    });
  }

  return [...buckets.values()].sort((left, right) => {
    if (left.account !== right.account) {
      return left.account < right.account ? -1 : 1;
    }
    return left.taxRate < right.taxRate
      ? -1
      : left.taxRate > right.taxRate
        ? 1
        : 0;
  });
}
